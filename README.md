# Ichinichi

A minimalist daily notes application designed to help you build and maintain a consistent writing habit. With end-to-end encrypted sync and a focus on great UX, it's the perfect tool for personal reflection and daily journaling.

<img width="1406" height="1061" alt="Image" src="https://github.com/user-attachments/assets/2be66a84-b428-4a0f-b4f0-436893a0a33d" />
<img width="1491" height="1061" alt="Image" src="https://github.com/user-attachments/assets/5a884db8-5ebc-4ce6-b335-9dae7904fb35" />

## Why Ichinichi?

いちにち (_ichi nichi_) means _one day_ in Japanese.

### 📝 **Minimalist Design for Consistency**

- **One Note Per Day**: No complexity, no distractions—just write
- **Read-Only Past**: Protect your streak by locking days once they are more than a day old
- **Future Dates Disabled**: Focus on today, not tomorrow
- **Empty Note Auto-Delete**: If you write nothing, nothing is saved—keeping your calendar clean

### 🔐 **End-to-End Encrypted**

- **Encrypted on Your Device**: Notes, their dates and images are encrypted before they are stored or sent
- **The Server Can't Read Them**: It never gets your password, your recovery key or the key to your notes
- **Recovery Key**: Forgot your password? The recovery key opens your notes, and only you have it

### 🎯 **Exceptional User Experience**

- **Instant Start**: Write immediately—no account required
- **Year-at-a-Glance**: Visual calendar shows your writing streak at a glance
- **Seamless Sync**: Works offline, syncs when online
- **Responsive Design**: Beautiful on desktop, tablet, and mobile
- **Keyboard Navigation**: Escape to close, arrows to navigate

## Features

- **Local-First**: Notes live locally by default with optional cloud sync
- **Visual Indicators**: Days with notes show a small dot indicator
- **URL-Based Navigation**: Shareable URLs with year and date parameters
- **Auto-Save**: Your work is saved automatically as you type

## Demo

Visit the live demo: [Demo](https://ichinichi.app)

## Tech Stack

- **React 19** - UI framework
- **TypeScript** and **Effect 4** - Services, errors and concurrency
- **Vite** - Build tool and dev server
- **IndexedDB** - Local persistence, encrypted
- **WebCrypto** and **Argon2id** - Encryption and key derivation
- **Supabase** - Optional sync backend

## Getting Started

### Prerequisites

- Node.js 20.19 or newer
- Yarn 4, through Corepack: `corepack enable`

### Installation

1. Clone the repository:

```bash
git clone https://github.com/yourusername/ichinichi.git
cd ichinichi
```

2. Install dependencies:

```bash
yarn install
```

3. Start the development server:

```bash
yarn workspace @ichinichi/web dev
```

4. Open [http://127.0.0.1:5174](http://127.0.0.1:5174) in your browser

Without a server in the settings, nothing about accounts is shown. [STATUS.md](STATUS.md) says how
to try accounts and sync with a Supabase on your own computer. `yarn dev` starts the previous
app, which is still in `src`.

## Building for Production

Build the optimized production bundle:

```bash
yarn build
```

This builds the app in `apps/web` into `dist`, with the settings of ichinichi.app that are
written in `scripts/build-release.mjs`. The variables of the host are not used. The previous
app, in `src`, is built with `yarn build:previous`.

To host it yourself with sync, create a Supabase project, apply only
`supabase/migrations/20261226_encrypted_journals.sql` to it, and put its address and publishable
key into `scripts/build-release.mjs`.

Preview the production build locally:

```bash
yarn preview
```

## Deployment

### Cloudflare Workers & Pages (Recommended)

This project includes Wrangler configuration for deployment to Cloudflare's new Workers & Pages platform:

**Method 1: Direct Deployment with Wrangler CLI**

1. Login to Cloudflare:

   ```bash
   yarn wrangler login
   ```

2. Deploy your site:

   ```bash
   yarn deploy
   # or
   yarn cf:deploy
   ```

3. Your site will be live at `https://ichinichi.pages.dev`

**Method 2: Git Integration (Legacy Pages Tab)**

1. Push your code to GitHub
2. Go to Cloudflare Dashboard → Workers & Pages
3. Click "Create application" → Select "Pages" tab
4. Connect your GitHub repository
5. Use these build settings:
   - **Build command**: `yarn build`
   - **Build output directory**: `dist`

**Note**: Cloudflare deprecated standalone Pages in April 2025. Workers with Static Assets is now the recommended approach, which this project is configured for via `wrangler.toml`.

### Local Preview with Cloudflare

Test your production build locally with Cloudflare's runtime:

```bash
yarn build
yarn cf:dev
```

### Other Platforms

This is a standard Vite + React app and can be deployed to:

- Vercel
- Netlify
- GitHub Pages
- Any static hosting service

## Usage

### Writing Notes

1. The app opens to the current year's calendar view
2. Click on today's date (highlighted) to open the note editor
3. Write your note - it auto-saves as you type
4. Press Escape or click outside the modal to close

### Viewing Past Notes

1. Days with notes show a small dot indicator
2. Click any past date to view its note. Only yesterday's note, and empty days of the last month, can be edited
3. Future dates are not clickable

### Navigating Years

- Use the left/right arrow buttons to move between years
- Click the year button to jump back to the current year

## How It Helps Your Streak

### Built for Consistency

- **No Overwhelm**: One note per day means no decision fatigue
- **Protected Past**: Only today and yesterday are editable, so you focus on now
- **Visual Progress**: See your writing streak grow throughout the year
- **Frictionless**: Start writing in seconds, no setup required

### Privacy First

- **Your Thoughts, Your Business**: E2EE means your reflections stay private
- **Local by Default**: Your data lives on your device until you choose otherwise
- **Optional Sync**: Use it locally forever, or sync when you're ready

## User Flow

1. Open the app and start writing immediately (local mode by default).
2. After your first note, you can choose to sign in and sync, or keep using it locally.
3. Signing up shows you a recovery key to keep. Then your notes are synced, encrypted.
4. You can keep working offline; sync catches up when you are back online.

## Project Structure

```
apps/web/               # The app
└── src/features/       # One folder for each feature: editor, calendar, account, search, ...
packages/
├── core/               # Days, notes, editing rules, merging
├── contracts/          # Interfaces between the packages
├── crypto/             # Keys and encryption
├── journal/            # Reads, writes and merges encrypted notes
├── store/              # IndexedDB
├── sync/               # Keeps the device and the server in step
├── remote-supabase/    # The server side
├── machine/            # State machines
├── legacy-import/      # Reads notes from before December 27, 2026
└── testing/ boundaries/
src/                    # The previous app, kept for going back
```

See [docs/architecture.md](docs/architecture.md) for how the parts fit together.

## Security & Privacy

Your notes are encrypted with **AES-256-GCM** before they are stored on your device, and stay
encrypted on the way to the server.

- **One random key for each journal.** It is never stored as it is, only wrapped by a key of your
  device, by your password and by your recovery key. Any one of them opens it.
- **The device key** stays in your browser and cannot be read out of it. With it the app opens
  without asking for a password.
- **Your password never leaves your device.** The server gets a secret derived from it, which
  cannot open your notes. Changing the password does not encrypt the notes again.
- **The recovery key** is shown when you sign up. If you lose it and your password, nobody can
  open the notes on the server.
- **What the server sees:** your email address, how many notes and images there are, roughly how
  large, and when they change. Not their text, dates or weather.

Somebody who uses your browser profile can open the app and read your notes, also after you have
signed out. Clearing the browser's data deletes the notes on that device. Without an account
there is no other copy, so export them first.

The whole story, with its limits: [docs/encryption.md](docs/encryption.md).

## Browser Support

Current versions of Chrome, Edge, Firefox and Safari. The browser tests run in Chromium, Firefox
and WebKit.

## Development

### Code Style

This project uses:

- ESLint for code linting
- TypeScript strict mode
- Consistent code formatting

Run the linter:

```bash
yarn lint
```

### Architecture Principles

- **Minimalism**: Only essential features, no bloat—designed for daily use
- **Privacy First**: Notes and images are encrypted before they are stored or leave the device
- **Local-First**: All data stays in your browser until you choose otherwise
- **Type Safety**: Full TypeScript coverage for reliability
- **Responsive**: Mobile-first design approach
- **Accessibility**: Semantic HTML and keyboard navigation

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT License - feel free to use this project however you'd like.

## Acknowledgments

Built with modern web technologies and a focus on simplicity and user experience.

---

Made with care by katspaugh
