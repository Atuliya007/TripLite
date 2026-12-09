# TripLite – Travel Planner

TripLite is a travel planning application built using **React, Vite, Express.js, MongoDB, and Mongoose**.

It helps users manage their travel plans, including trips, packing checklists, and expenses. It also supports account-based data storage and session management.

## Tech Stack

- **Frontend:** React, Vite
- **Backend:** Node.js, Express.js
- **Database:** MongoDB, Mongoose
- **Development Tools:** npm, Nodemon

## Requirements

Before running the project, make sure you have:

- Node.js 20.19+ or 22.12+
- npm
- MongoDB Community Server running locally, or a MongoDB Atlas connection URI

## Installation and Setup

### 1. Clone the repository

```bash
git clone YOUR_REPOSITORY_URL
cd triplite
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create your `.env` file from the example:

```bash
copy .env.example .env
```

Configure the following variables in `.env`:

```env
PORT=3000
MONGODB_URI=your_mongodb_connection_string
SESSION_SECRET=your_random_secret
TRUST_PROXY_HOPS=0
APP_TIME_ZONE=Asia/Kolkata
```

Generate a secure session secret using:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Never share or commit your `.env` file.

## Running the Project

TripLite requires two terminals during development.

### 1. Start the Backend

From the project root:

```bash
npm run dev
```

The backend runs at:

`http://localhost:3000`

### 2. Start the Frontend

Open a second terminal:

```bash
cd client
npm install
npm run dev
```

The frontend normally runs at:

`http://127.0.0.1:5173`

Open the frontend URL in your browser.

## Production Build

To create a production build:

```bash
npm run build
```

To start the application:

```bash
npm start
```

## Project Structure

```text
triplite/
├── api/
├── client/          # React frontend
├── scripts/
├── server/          # Express backend
├── screenshots/
├── .env.example
├── package.json
├── README.md
└── vercel.json
```

## Security Notes

- Keep `.env` private.
- Never commit database credentials or session secrets.
- Do not commit `node_modules`.
- Use environment variables for sensitive configuration.