const crypto = require("node:crypto");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand,
  DeleteCommand, QueryCommand } =  require("@aws-sdk/lib-dynamodb");

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TableName = process.env.TABLE;
const put = (Item) => db.send(new PutCommand({ TableName, Item }));
const remove = (pk, sk) => db.send(new DeleteCommand({ TableName, Key: { pk, sk } }));

// All items of one owner whose sk lies between two texts
async function list(pk, from, to) {
  const items = [];
  let ExclusiveStartKey;
  do { // DynamoDB answers in pages of up to 1 MB
    const page = await db.send(new QueryCommand({
      TableName,
      ExclusiveStartKey,
      KeyConditionExpression: "pk = :pk AND sk BETWEEN :from AND :to",
      ExpressionAttributeValues: { ":pk": pk, ":from": from, ":to": to },
    }));
    items.push(...page.Items);
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

// ---------- Dates ----------
// The local date and time, such as ["2027-01-14", "18:00"]
const now = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: process.env.TIME_ZONE, dateStyle: "short", timeStyle: "short",
}).format(new Date()).split(" ");

const daysBefore = (day, n) => new Date(Date.parse(day) - n * 864e5).toISOString().slice(0, 10);

// The first day of the current day, week (from Monday) or month
function periodStart(rhythm, day) {
  if (rhythm === "weekly") return daysBefore(day, (new Date(day).getUTCDay() + 6) % 7);
  if (rhythm === "monthly") return day.slice(0, 8) + "01";
  return day;
}

// ---------- Habits ----------
async function readHabits(user, day) {
  const habits = await list(user, "HABIT#", "HABIT#~");
  const entries = await list(user, `ENTRY#${daysBefore(day, 31)}`, `ENTRY#${day}#~`);
  return habits.map(({ pk, sk, ...habit }) => {
    const mine = entries.filter((e) => e.habit === habit.id);
    const start = periodStart(habit.rhythm, day);
    return {
      ...habit,
      today: mine.find((e) => e.day === day)?.amount || 0,
      done: mine.filter((e) => e.day >= start).reduce((sum, e) => sum + e.amount, 0),
    };
  });
}

class Mistake extends Error {}
function check(ok, message) { if (!ok) throw new Mistake(message); }
const isCount = (n, min) => Number.isInteger(n) && n >= min && n <= 100000;

async function saveHabit(user, { name, rhythm, target, unit, time }) {
  check(typeof name === "string" && name.trim() && name.length <= 80, "Give the habit a name.");
  check(["daily", "weekly", "monthly"].includes(rhythm), "Pick daily, weekly or monthly.");
  check(isCount(target, 1), "The target must be a whole number above 0.");
  check(typeof unit === "string" && unit.trim() && unit.length <= 20, "Say what you count, such as sessions.");
  check(time === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(time), "The reminder time is not valid.");
  const id = crypto.randomUUID();
  await put({
    pk: user, sk: `HABIT#${id}`, id, name: name.trim(), rhythm, target, unit: unit.trim(), time,
    created: now().join("T"), // no reminder for a time before the habit existed
    reminded: "", // the last day whose reminder was dealt with
  });
}

async function saveProgress(user, { id, amount }) {
  const [day] = now();
  check((await list(user, "HABIT#", "HABIT#~")).some((h) => h.id === id), "That habit no longer exists.");
  check(isCount(amount, 0), "The amount is not valid.");
  await put({ pk: user, sk: `ENTRY#${day}#${id}`, habit: id, day, amount });
}

// ---------- Phone alerts ----------
// Sathi's own pair of keys, made once. The private one (jwk) never leaves the backend.
async function pushKeys() {
  const Key = { pk: "SATHI", sk: "PUSHKEYS" };
  const read = async () => (await db.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item;
  const saved = await read();
  if (saved) return saved;
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const publicKey = Buffer.concat([
    Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url"),
  ]).toString("base64url");
  try {
    await db.send(new PutCommand({
      TableName, Item: { ...Key, jwk, publicKey }, ConditionExpression: "attribute_not_exists(pk)",
    }));
  } catch (error) { // another run was quicker, so use its keys
    if (error.name !== "ConditionalCheckFailedException") throw error;
  }
  return read();
}

const deviceKey = (user, endpoint) =>
  `${user}#${crypto.createHash("sha256").update(String(endpoint)).digest("hex")}`;

async function saveDevice(user, { endpoint }) {
  check(typeof endpoint === "string" && endpoint.length < 1000
    && endpoint.startsWith("https://fcm.googleapis.com/"), "Phone alerts need the Chrome browser.");
  const device = { pk: "DEVICES", sk: deviceKey(user, endpoint), user, endpoint };
  await put(device);
  check(await push(device) === "sent", "The test alert could not be sent. Try again.");
}

// Asks Google's push service to wake one device. Returns "sent", "gone" or "failed".
async function push({ sk, endpoint }) {
  try {
    const { jwk, publicKey } = await pushKeys();
    const text = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
    const note = text({ typ: "JWT", alg: "ES256" }) + "." + text({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: `mailto:${process.env.CONTACT}`,
    });
    const key = crypto.createPrivateKey({ key: jwk, format: "jwk" });
    const signature = crypto.sign("sha256", Buffer.from(note), { key, dsaEncoding: "ieee-p1363" });
    const answer = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `vapid t=${note}.${signature.toString("base64url")}, k=${publicKey}`,
        ttl: "3600",
        urgency: "high",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (answer.ok) return "sent";
    if (answer.status === 404 || answer.status === 410) { // the subscription has expired
      await remove("DEVICES", sk);
      return "gone";
    }
    console.error("Alert not sent:", answer.status, await answer.text());
  } catch (error) {
    console.error("Alert not sent:", error.message);
  }
  return "failed";
}

// ---------- Reminders ----------
const WINDOW = 60; // a late reminder is still sent for this many minutes

// Is this habit's reminder for this day open, and not dealt with yet?
function isOpen(habit, day, time, today) {
  if (!habit.time || habit.reminded >= day) return false;
  const moment = `${day}T${habit.time}`;
  const minutesLate = (Date.parse(`${today}T${time}Z`) - Date.parse(`${moment}Z`)) / 60000;
  return minutesLate >= 0 && minutesLate <= WINDOW && moment >= habit.created;
}

// Notes the day on the habit. Only one run can succeed, so a repeated run sends nothing.
async function claim(user, habit, day) {
  try {
    await db.send(new UpdateCommand({
      TableName,
      Key: { pk: user, sk: `HABIT#${habit.id}` },
      UpdateExpression: "SET reminded = :day",
      ConditionExpression: "reminded < :day",
      ExpressionAttributeValues: { ":day": day },
    }));
    return true;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

// Undoes a claim, so that the next run tries again
const release = (user, habit) => db.send(new UpdateCommand({
  TableName,
  Key: { pk: user, sk: `HABIT#${habit.id}` },
  UpdateExpression: "SET reminded = :before",
  ConditionExpression: "attribute_exists(pk)",
  ExpressionAttributeValues: { ":before": habit.reminded },
})).catch((error) => console.error("Could not release:", error.message));

async function remindUser(user, devices, today, time) {
  const habits = await list(user, "HABIT#", "HABIT#~");
  // Shortly after midnight, a late reminder can still belong to yesterday
  const days = time <= "01:00" ? [daysBefore(today, 1), today] : [today];
  const claimed = [];
  for (const day of days) {
    if (!habits.some((h) => isOpen(h, day, time, today))) continue; // most minutes end here
    for (const habit of (await readHabits(user, day)).filter((h) => isOpen(h, day, time, today))) {
      if (!await claim(user, habit, day)) continue;
      const finished = habit.done >= habit.target || (habit.rhythm !== "daily" && habit.today > 0);
      if (!finished) claimed.push(habit);
    }
  }
  if (!claimed.length) return;
  const results = await Promise.all(devices.map(push));
  // Try again next minute if no device got the alert and at least one might still work
  if (!results.includes("sent") && results.includes("failed")) {
    await Promise.all(claimed.map((habit) => release(user, habit)));
  }
}

// Runs every minute
async function sendReminders() {
  const [today, time] = now();
  const users = Object.entries(Object.groupBy(await list("DEVICES", " ", "~"), (d) => d.user));
  while (users.length) { // ten users at a time
    await Promise.all(users.splice(0, 10).map(([user, devices]) =>
      remindUser(user, devices, today, time)
        .catch((error) => console.error("Reminder problem:", error))));
  }
}

// ---------- Start ----------
const reply = (statusCode, data) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(data),
});

exports.handler = async (event) => {
  if (event.job === "reminders" && !event.requestContext) return sendReminders();
  try {
    const user = "USER#" + event.requestContext.authorizer.jwt.claims.sub;
    const data = event.body ? JSON.parse(event.body) : {};
    switch (`${event.requestContext.http.method} ${event.rawPath}`) {
      case "GET /habits": break;
      case "GET /key": return reply(200, { publicKey: (await pushKeys()).publicKey });
      case "POST /add": await saveHabit(user, data); break;
      case "POST /progress": await saveProgress(user, data); break;
      case "POST /remove": await remove(user, `HABIT#${data.id}`); break;
      case "POST /device": await saveDevice(user, data); break;
      case "POST /forget": await remove("DEVICES", deviceKey(user, data.endpoint)); break;
      default: return reply(404, { message: "Not found" });
    }
    return reply(200, await readHabits(user, now()[0]));
  } catch (error) {
    if (error instanceof Mistake) return reply(400, { message: error.message });
    console.error(error);
    return reply(500, { message: "Something went wrong. Try again." });
  }
};
