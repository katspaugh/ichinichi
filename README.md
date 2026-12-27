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

### 🔐 **End-to-End Encrypted Sync**

- **Client-Side Encryption**: Your notes are encrypted before they leave your device
- **Zero-Knowledge Architecture**: We can't read your notes, even if we wanted to
- **AES-GCM Encryption**: Industry-standard cryptographic protection
- **Device & Cloud Keys**: Multi-key support ensures your data is always secure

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

- **React 18** - UI framework
- **TypeScript** - Type safety
- **Vite** - Fast build tool and dev server
- **CSS Custom Properties** - Theming system
- **IndexedDB** - Local persistence
- **Supabase** - Optional sync backend

## Getting Started

### Prerequisites

- Node.js 18+ or higher
- Yarn (recommended) or npm

### Installation

1. Clone the repository:

```bash
git clone https://github.com/yourusername/ichinichi.git
cd ichinichi
```

2. Install dependencies:

```bash
yarn install
# or
npm install
```

3. Start the development server:

```bash
yarn dev
# or
npm run dev
```

4. Open [http://localhost:5173](http://localhost:5173) in your browser

## Building for Production

Build the optimized production bundle:

```bash
yarn build
# or
npm run build
```

This builds the app in `apps/web` into `dist`, with the settings of ichinichi.app that are
written in `scripts/build-release.mjs`. The variables of the host are not used. The previous
app, in `src`, is built with `yarn build:previous`.

Preview the production build locally:

```bash
yarn preview
# or
npm run preview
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
2. Click any past date to view its note (read-only, except yesterday)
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
3. Signing in creates a cloud account and migrates your existing local notes.
4. You can keep working offline; sync catches up when you are back online.

## Project Structure

```
src/
├── components/    # Views: calendar, today's log, note editor, settings, dialogs
├── controllers/   # View models for the app and its dialogs
├── contexts/      # React context providers
├── hooks/         # State and effects
├── domain/        # Types, interfaces and rules
├── services/      # Encryption, Supabase client, device preferences
├── storage/       # RxDB database, cloud sync, keys
├── utils/         # Dates, sanitizing, URL state
└── styles/        # CSS and themes
```

See `docs/architecture.md` for how the layers fit together.

## Security & Privacy

### End-to-End Encryption (E2EE)

Your notes are encrypted with **AES-GCM** before they ever leave your device. On the device itself they are stored without encryption, so anyone with access to your browser profile can read them. For synced notes this means:

- **Zero-Knowledge**: We can't read your notes, even if we wanted to
- **Visible Metadata**: Note dates, timestamps and photo details, such as file names and sizes, are not encrypted
- **Client-Side Only**: Encryption happens in your browser, not on our servers
- **Industry Standard**: Using the same cryptographic primitives as major messaging apps

### Key Management

- **Local Mode**: Device-bound keys auto-unlock seamlessly
- **Cloud Mode**: Password-derived keys with secure key wrapping
- **Multi-Key Support**: Notes work across devices without re-encryption

### Data Storage

For a deeper explanation of the key hierarchy and unlock flow, see `docs/key-derivation.md`.
For the data flow across local storage and cloud sync, see `docs/data-flow.md`.

#### Local mode (default)

- A device-bound vault key is created on first load without prompting.
- Notes and images are stored in IndexedDB without encryption. The vault key does not protect them on the device.
- The vault can auto-unlock using a non-exportable device key stored in IndexedDB.

#### Cloud mode (optional)

- When you sign in, a password-derived key wraps the same vault key.
- Notes are encrypted client-side before syncing to Supabase.
- An unencrypted local copy is kept for offline use.

#### Data durability

- Clearing browser data deletes local notes and local keys.
- Cloud sync acts as a backup once you sign in.

## Browser Support

- Chrome/Edge 90+
- Firefox 88+
- Safari 14+
- Any modern browser with ES2020 support

## Development

### Code Style

This project uses:

- ESLint for code linting
- TypeScript strict mode
- Consistent code formatting

Run the linter:

```bash
yarn lint
# or
npm run lint
```

### Architecture Principles

- **Minimalism**: Only essential features, no bloat—designed for daily use
- **Privacy First**: Note text and photos are end-to-end encrypted before they leave the device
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
