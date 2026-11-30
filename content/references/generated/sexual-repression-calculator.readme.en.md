---
title: Sexual-Repression-Calculator README
url: https://github.com/SamuelCheston/Sexual-Repression-Calculator/blob/main/README.md
publishedAt: 2026-01-23
summary: Sexual-Repression-Calculator
tags: Sexual-Repression-Calculator
lang: en
status: canonical
source: github
topic: readme
repo: SamuelCheston/Sexual-Repression-Calculator
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Sexual-Repression-Calculator README

> Source: https://github.com/SamuelCheston/Sexual-Repression-Calculator/blob/main/README.md
> Repository: SamuelCheston/Sexual-Repression-Calculator
> Branch: main
> Description: Sexual-Repression-Calculator
> Topics: n/a
> Last updated: 2026-01-23
> Fetched at: 2026-11-30T09:56:02.204Z
# Sexual Repression Index Calculator

🧠 **A professional mental-health assessment tool based on scientific research**

## Project overview

The Sexual Repression Index Calculator is a professional assessment tool based on several validated psychometric scales. It helps users understand their sexual-psychology characteristics scientifically and supports the development of sexual health and intimate relationships.

### ✨ Core features

- 🔬 **Scientifically reliable**: based on internationally recognized scales such as SIS/SES, Mosher sexual guilt, KISS-9 and SOS
- ⚡ **Dual versions**: quick test (39 items, 8–15 minutes) + full version (117 items, 25–40 minutes)
- 📊 **Professional analysis**: four-dimension analysis + SRI index (0–100) + personalized suggestions
- 🔒 **Privacy protection**: 100% local data processing, no server transmission
- 📱 **Modern UI**: responsive design, supports all devices
- 💾 **Data management**: history, data export, autosave
- 🔗 **Social sharing**: multi-platform sharing, smart copy, QR code generation

## 🚀 Quick start

### Requirements

- Node.js >= 22.0.0
- A modern browser

### Install and run

```
# Clone the project
git clone [project-url]
cd Sexual-Repression-Calculator

# Install dependencies
npm install

# Start the development server
npm run dev

# Build the production version
npm run build

# Start the production server
npm start
```

### Run with Docker

```bash
docker run -p 8000:8000 appe233/sexual-repression-calculator
```

### Access the app

- Development: http://localhost:3000
- Production: depending on the deployment configuration

## ☁️ Cloudflare Pages deployment

The project is optimized for Cloudflare Pages and can be deployed easily.

### Deployment configuration

- **Build command**: `npm run cf:deploy`
- **Output directory**: `dist`

### Deployment steps

1. Push the code to a GitHub repository
2. Create a Pages application in the Cloudflare Dashboard
3. Connect the GitHub repository
4. Configure the build settings:
   - Build command: `npm run cf:deploy`
   - Output directory: `dist`
5. Click deploy

### Anti-abuse features

To prevent the project from being resold maliciously, it provides two anti-abuse mechanisms:

1. **Redirect page mechanism** (recommended for fully blocking access):
   - Add an environment variable in the Cloudflare Pages project settings:
     - `ABUSE_REDIRECT_ENABLED` = `true`
   - When this environment variable is set to `true`, all visits redirect to the anti-abuse notice page
   - That page counts down 5 seconds and then automatically redirects to the original GitHub project address
   - Users can also click a button to redirect immediately

2. **Popup reminder mechanism** (for reminding users):
   - Add an environment variable in the Cloudflare Pages project settings:
     - `SHOW_ABUSE_POPUP` = `true`
   - When this environment variable is set to `true`, users see an anti-abuse reminder popup when visiting the site
   - After closing the popup, users can use the site normally

You can choose either mechanism or use both together.

### Notes

- This app is a pure static React application; all data processing happens on the client
- No server-side API is required; all features work in the browser
- The app stores user data in localStorage; data is not uploaded to a server
- Use the `--legacy-peer-deps` flag to resolve dependency conflicts

## 📋 Feature description

### Assessment versions

#### 🏃‍♂️ Quick test (recommended)
- **Duration**: 8–15 minutes
- **Items**: 39
- **Scales**: SIS/SES-SF (14) + Mosher sexual guilt (10) + KISS-9 (9) + SOS screening (5)
- **Suitable for**: first use, quick understanding

#### 🎯 Full version
- **Duration**: 25–40 minutes
- **Items**: 117
- **Scales**: full SIS/SES (45) + full Mosher (28) + KISS-9 (9) + full SOS (21) + BSAS (23)
- **Suitable for**: in-depth analysis, professional counseling

### Core algorithm

#### SRI index calculation
```
SRI = Σ(standardized dimension scores) → 0-100 mapping
Four dimensions: SOS reverse + sexual guilt + sexual shame + SIS dominance
```

#### Level classification
- Very low (0-20): little repression
- Low (20-40): mild repression
- Medium (40-60): moderate repression
- High (60-80): relatively high repression
- Very high (80-100): high repression

## 🏗️ Technical architecture

### Frontend stack

- **Framework**: React 19 + TypeScript
- **Routing**: React Router v7
- **Styling**: Tailwind CSS + shadcn/ui
- **State management**: React Query + React Hooks
- **Charts**: Recharts
- **Forms**: React Hook Form + Zod
- **Icons**: Lucide React

### Backend stack

- **Runtime**: Deno Edge Function
- **Framework**: Hono.js + zValidator
- **Data validation**: Zod
- **Build tool**: Rsbuild

### Data architecture

```
User data flow:
Informed consent → demographic information → questionnaire assessment → result calculation → local storage
                                    ↓
                        history ← data export
```

## 📁 Project structure

```
src/
├── components/          # React components
│   ├── assessment/      # assessment components
│   ├── common/         # common components
│   └── ui/             # shadcn/ui components
├── pages/              # page components
├── lib/                # utility libraries
│   ├── scales/         # scale definitions
│   ├── calculator/     # calculation engine
│   └── storage/        # storage management
├── types/              # TypeScript types
├── server/             # server-side code
└── styles/             # style files
```

## 🔒 Privacy protection

### Data security commitments

- ✅ **Local processing**: all data is processed on the client, never uploaded to a server
- ✅ **Anonymization**: exported data is fully anonymized
- ✅ **User control**: users have complete control over their data
- ✅ **Secure cleanup**: a secure data-deletion feature is provided
- ✅ **Transparency**: open-source code, fully transparent

### Data storage

- **Location**: browser localStorage
- **Content**: assessment answers, result analysis, demographic information
- **Encryption**: client-side storage, no encrypted transmission needed
- **Cleanup**: users can fully delete it at any time

## 📊 Scientific basis

### Scale sources

1. **SIS/SES**: the dual control model scale by Janssen et al.
2. **Mosher sexual guilt**: a classic sexual-guilt measurement tool
3. **KISS-9**: the sexual shame scale by Kyle et al.
4. **SOS**: the sexual opinion survey by Fisher et al.
5. **BSAS**: the sexual attitudes scale by Hendrick et al.

### Reliability and validity

- All scales have undergone rigorous psychometric validation
- Good internal consistency and test-retest reliability
- Validated across multiple cultural contexts

## 🛠️ Development guide

### Code style

- TypeScript strict mode
- ESLint + Prettier formatting
- Component-based design principles
- Functional programming preferred

### Contribution guide

1. Fork the project
2. Create a feature branch
3. Commit changes
4. Open a Pull Request

### Testing

```
# Type checking
npm run type-check

# Code checking
npm run lint

# Build test
npm run build
```

## 📖 Usage guide

### Start an assessment

1. Visit the home page and choose an assessment version
2. Read the informed consent carefully
3. Fill in basic demographic information
4. Complete the questionnaire following the instructions
5. View the detailed result analysis

### Result interpretation

- **SRI index**: comprehensive repression level (0-100)
- **Four-dimension analysis**: identification of specific problem areas
- **Personalized suggestions**: improvement suggestions based on results
- **Non-diagnostic**: for self-understanding only, not a substitute for professional diagnosis

## ⚠️ Important statement

- This tool is for education and self-understanding only
- It cannot replace professional mental-health services
- If you have serious mental-health problems, please seek professional help
- Assessment results do not constitute a medical diagnosis

## 📄 License

This project uses the MIT License - see the [LICENSE](LICENSE) file for details.

## 🤝 Support

If you find this project helpful, please give us a ⭐️

---

**Sexual Repression Index Calculator** - letting scientific research serve personal growth and sexual health development
