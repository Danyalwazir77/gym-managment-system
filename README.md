# Iron Peak Gym - Gym Management System (beginner demo)

Vite + plain JavaScript + Firebase Authentication (email/password) + Cloud Firestore, hosted on Vercel.
All names, phone numbers and CNICs in the demo data are fictional.

## System design summary

- A single page app. After login, the tabs shown depend on the user's role (`users/{uid}.role`).
- **Main workflow:** receptionist opens *Register member*, fills in details, picks a plan and payment method.
  One Firestore transaction then creates the member (ID `M-00001`), the payment (receipt `R-000001`) and
  bumps two counters. Start/expiry dates are computed from the plan length. The receipt can be printed.
  Check-in (member ID typed or scanned into the Members tab) writes an attendance record.
  Renewal repeats the payment step.
- **Security lives in `firestore.rules`**: deny by default, every write is validated, payments and attendance
  are create-only, and only an admin can write `users` (so nobody can grant themselves a role).
  The browser code also validates input to show friendly messages, but the rules are what protect the data.

| Role | Can do |
|---|---|
| admin | everything below, dashboard, plans and pricing, discounts, refunds, role assignment |
| receptionist | register members, renew, record payments, check-in, see only payments they recorded |
| trainer | see members assigned to them |
| member | see and edit own phone/email/address, own membership, payments and attendance |

## Folder layout

```
gym-management/
  index.html            page shell
  package.json          scripts and dependencies
  .env.example          template for VITE_FIREBASE_* values (copy to .env.local)
  .gitignore            keeps .env.local and service account keys out of Git
  firebase.json         tells the Firebase CLI which rules/indexes files to deploy
  firestore.rules       security rules
  firestore.indexes.json composite indexes
  src/firebase.js       the only Firebase initialization
  src/main.js           login, role-based tabs, all screens
  src/data.js           Firestore reads/writes and the transactions
  src/validate.js       input validation
  src/util.js           escaping, formatting, error messages
  src/style.css         minimal styles
```

## Firestore collections

| Collection / document ID | Fields |
|---|---|
| `users/{authUid}` | `email`, `name`, `role` (admin / receptionist / trainer / member), `memberId` (members only), `maxMembers` (trainers only) |
| `plans/{planId}` e.g. `monthly` | `name`, `durationDays`, `price`, `admissionFee`, `active` |
| `members/{memberId}` e.g. `M-00001` | `memberId`, `name`, `phone`, `cnic`, `email`, `address`, `health`, `planId`, `planName`, `startDate`, `expiryDate`, `trainerId`, `lastReceiptNo`, `createdBy`, `createdAt` |
| `payments/{receiptNo}` e.g. `R-000001` | `receiptNo`, `memberId`, `memberName`, `planId`, `planName`, `type` (registration / renewal), `planPrice`, `admissionFee`, `discount`, `total`, `method` (cash / card / bank_transfer), `createdBy`, `createdAt` |
| `attendance/{memberId_YYYY-MM-DD}` | `memberId`, `memberName`, `date`, `checkedInAt`, `markedBy` |
| `counters/members`, `counters/receipts` | `next` |
| `refunds/{receiptNo}` | `receiptNo`, `memberId`, `amount`, `reason`, `createdBy`, `createdAt` |
| `auditLogs/{autoId}` | `action`, `receiptNo`, `memberId`, `by`, `reason`, `at` |

Membership status (active / expiring / expired) is calculated from `expiryDate`, not stored.

## Business rules: where each one is enforced

| Rule | Enforced by |
|---|---|
| Unique member ID | counter transaction; a member document can only be created, never overwritten |
| Active only after payment | member create/renew is rejected unless a matching payment is written in the same transaction |
| Expiry from plan length | rules check `expiryDate = startDate + plan.durationDays` |
| One active plan at a time | rules allow renewal only within 7 days of expiry or after it |
| Expired members blocked | attendance create is rejected when `expiryDate` has passed |
| Payments are permanent | `update`/`delete` are denied; refunds are admin-only and create a `refunds` doc plus an `auditLogs` entry |
| Discounts need admin | rules reject `discount > 0` unless the writer is an admin (only admins see the field) |
| Role-based access | `users` writable by admin only; every collection checks the caller's role |
| Trainer member limit | **app only** (rules cannot count documents) - checked on registration |

Not included (would need a backend, Storage or more time): SMS/email welcome and reminder messages
(the dashboard lists expiring members instead), photo upload, QR image (any QR generator can encode the member ID),
class booking and waiting list, freezes and late fees, workout/diet plans, and backups
(enable scheduled backups in the Firebase console).

## Setup

Requires Node.js 20.19 or newer.

### 1. Connect your Firebase project

1. Go to https://console.firebase.google.com, **Add project**, finish the wizard.
2. **Build > Authentication > Get started > Sign-in method > Email/Password > Enable > Save**.
3. **Build > Firestore Database > Create database**, choose a location, start in **production mode**.
4. **Project settings (gear) > General > Your apps > Web (`</>`)**, register an app (no Firebase Hosting). Copy the `firebaseConfig` values.
5. In the project folder: `cp .env.example .env.local` and paste the values:
   `apiKey` -> `VITE_FIREBASE_API_KEY`, `authDomain` -> `VITE_FIREBASE_AUTH_DOMAIN`, `projectId` -> `VITE_FIREBASE_PROJECT_ID`,
   `storageBucket` -> `VITE_FIREBASE_STORAGE_BUCKET`, `messagingSenderId` -> `VITE_FIREBASE_MESSAGING_SENDER_ID`, `appId` -> `VITE_FIREBASE_APP_ID`.

### 2. Deploy rules, create the first user, run locally

```bash
npm install
npx firebase-tools login
npx firebase-tools use --add          # pick your project, alias "default"
npx firebase-tools deploy --only firestore:rules,firestore:indexes
```

Indexes take a few minutes to build; until then some lists show "Firestore needs an index".

Create the first admin (the console bypasses rules, so this works):

1. **Authentication > Users > Add user**: enter an email and password, then copy the **User UID**.
2. **Firestore Database > Start collection** `users`, Document ID = that UID, fields (all strings):
   `email` = the email, `name` = `Demo Admin`, `role` = `admin`.

```bash
npm run dev      # open http://localhost:5173
```

Log in as the admin, open **Setup > Load demo data** (3 plans, 2 fictional members, `M-00001` and `M-00002`).
For other roles: add the user in **Authentication > Users**, then in **Setup > User roles** paste the UID and choose a role
(a member login needs `Member ID` such as `M-00001`; a trainer can be picked on the registration form).
Also, in **Authentication > Settings > User actions**, you can disable self sign-up so only admins create accounts.

### 3. Publish to GitHub and Vercel

```bash
git init
git add .
git status                      # confirm .env.local is NOT listed
git commit -m "Gym management demo"
git branch -M main
git remote add origin https://github.com/<your-user>/gym-management.git
git push -u origin main
```

1. https://vercel.com/new > **Import Git Repository** > choose the repo.
2. Framework Preset **Vite**, Build Command `npm run build`, Output Directory `dist`.
3. **Environment Variables**: add the six `VITE_FIREBASE_*` names and values (Production and Preview). Click **Deploy**.
4. **Settings > Git > Production Branch** = `main`.

### 4. Verify

- **Login:** open the Vercel URL and sign in as the admin. Log out and in again.
- **Allowed action:** sign in as a receptionist (Setup > User roles), register a new fictional member. You get a member ID and receipt; check-in with that ID works.
- **Denied action:** Firebase console > Firestore > **Rules > Rules Playground**: simulate **update** on `/payments/R-000001` (or **create** on `/plans/test`) authenticated with the receptionist's UID. Result: denied. In the app, a receptionist also gets an error if they try to renew a member who still has more than 7 days left.
- **Push updates the site:** edit the `<title>` in `index.html`, then
  `git commit -am "Change title" && git push`. Vercel > **Deployments** shows a new build, then **Ready**. Refresh the live URL.
- **Later rule or index changes** are not deployed by Vercel. Run them separately:
  `npm run deploy:rules` and `npm run deploy:indexes`.
