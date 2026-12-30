# Sathi: a habit tracker built on AWS

Sathi is a small, serverless habit tracker. It shows today's habits, counts progress towards a daily, weekly or monthly target, and sends reminders to your phone.

For example, add **Gym, 3 sessions a week**, press **+1** after each session, and Sathi shows "1 of 3 sessions this week".

## Features

- Daily, weekly and monthly habits with your own targets
- Phone alerts in Chrome, even when the page is closed
- Private sign-in, with no public sign-up
- A history that a missed day never erases
- Plain JavaScript, HTML and CSS, with nothing to install

## Architecture

![Architecture diagram: the phone loads the page from Amplify, signs in with Cognito, and sends requests through API Gateway and Lambda to DynamoDB. EventBridge Scheduler starts Lambda every minute to send reminders through Google's push service.](docs/architecture.png)

| AWS service | What it does |
|---|---|
| AWS Amplify | Puts the web page online |
| Amazon Cognito | Checks the user name and password |
| Amazon API Gateway | Receives requests and blocks anyone who isn't signed in |
| AWS Lambda | Runs the backend code |
| Amazon DynamoDB | Stores the habits and the progress |
| Amazon EventBridge Scheduler | Starts the reminder check every minute |
| AWS IAM | Controls what each part is allowed to do |
| AWS CloudFormation | Creates everything except Amplify from one file |

## Files

| File | What it is |
|---|---|
| `template.yaml` | Describes the AWS services |
| `backend/index.js` | The backend code, to read or change |
| `backend/backend.zip` | The same code, ready to upload to Lambda |
| `page/index.html` | The web page |
| `page/sw.js` | Shows the phone alerts |
| `docs/architecture.png` | The architecture diagram |

## Set it up

You need an AWS account and a browser. Use the same AWS Region for every step.

1. **Download the files.** Choose **Code**, then **Download ZIP**, and unzip the download. Leave `backend.zip` zipped.
2. **Create the AWS services.** In CloudFormation, create a stack named `sathi-app` from `template.yaml`. Enter your time zone and a contact email address, and leave `PageAddress` as `*`. When it's finished, copy the three values from the **Outputs** tab.
3. **Upload the backend.** Open the function from the stack's **Resources** tab. On the **Code** tab, choose **Upload from**, then **.zip file**, and select `backend/backend.zip`.
4. **Create your user.** In Cognito, open the new user pool and create a user with a temporary password.
5. **Connect the page.** In `page/index.html`, replace the three `PASTE_` values with the ones from the **Outputs** tab. Then zip `index.html` and `sw.js` together, without the folder.
6. **Put the page online.** In Amplify, create an app with **Upload code** and add your zip file.
7. **Lock the API to your page.** Update the CloudFormation stack and set `PageAddress` to your Amplify address, without a `/` at the end.
8. **Try it.** Open the Amplify address in Chrome, sign in, add a habit and turn on phone alerts.

## Good to know

- **Cost:** AWS can charge for these services. Check **Billing and Cost Management** in the AWS console regularly.
- **Alerts:** they work in Chrome on Android and on a computer.
- **Contact email:** Google's push service sees this address with every alert.
- **Sign-in:** the page keeps its sign-in tokens in the browser's `localStorage`. Use **Sign out** on shared devices.
- **Changing the backend:** after you edit `backend/index.js`, zip it again as `backend.zip` before you upload it.

## Remove it

Delete the app in Amplify, then the `sathi-app` stack in CloudFormation. The DynamoDB table is kept on purpose, so that data isn't lost by accident. Delete it separately in DynamoDB.

<<<<<<< HEAD
---

*This is a learning project. The code was written with the help of Claude, an AI assistant.*
=======
>>>>>>> b0a4996102380038200c10f0cec662c27634d4b3
