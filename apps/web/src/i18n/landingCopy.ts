export type LandingLocale = 'plain' | 'technical';

export type ShowcaseTabId = 'compare' | 'remote' | 'themes';

export interface ShowcaseTabCopy {
  id: ShowcaseTabId;
  label: string;
  title: string;
  description: string;
  details: string[];
  image: string;
  imageAlt: string;
  isPortrait?: boolean;
}

export interface WorkflowStepCopy {
  number: string;
  title: string;
  body: string;
}

export interface ShortcutCopy {
  keys: string[];
  action: string;
}

export interface ComparisonRowCopy {
  feature: string;
  web: string | boolean;
  desktop: string | boolean;
}

export interface FaqItemCopy {
  question: string;
  answer: string;
}

export interface LandingDictionary {
  localeLabel: string;
  switcherAriaLabel: string;
  switcherOptions: Record<LandingLocale, string>;
  nav: {
    ariaLabel: string;
    features: string;
    workflow: string;
    desktopApp: string;
    faq: string;
  };
  hero: {
    title: string;
    subtitle: string;
    chooseFolder: string;
    desktopAppCta: string;
    fsNoteDefault: string;
    fsNoteWebkitDirectory: string;
    screenshotAlt: string;
    phoneInsetAlt: string;
  };
  recent: {
    heading: string;
    keptSuffix: string;
    goalPrefix: string;
    reviewedOf: (reviewed: number, total: number) => string;
    reselectHint: string;
    resume: string;
    removeTitle: string;
  };
  inspect: {
    heading: string;
    subtitle: string;
    tablistAriaLabel: string;
    tabs: ShowcaseTabCopy[];
  };
  workflow: {
    heading: string;
    subtitle: string;
    steps: WorkflowStepCopy[];
  };
  formatsAndShortcuts: {
    formatsHeading: string;
    formatsBody: string;
    previewLabel: string;
    previewItems: string[];
    rawLabel: string;
    rawItems: string[];
    shortcutsHeading: string;
    shortcutsBody: string;
    shortcuts: ShortcutCopy[];
  };
  download: {
    heading: string;
    subtitle: string;
    tableHeaders: {
      capability: string;
      web: string;
      desktop: string;
    };
    rows: ComparisonRowCopy[];
    cardHeading: string;
    cardSubtitle: string;
    downloadForPrefix: string;
    otherSystems: string;
    openSourceLabel: string;
    releaseNotes: string;
  };
  faq: {
    heading: string;
    items: FaqItemCopy[];
  };
  footer: {
    tagline: string;
    openFolderCta: string;
    sourceCode: string;
    license: string;
  };
}

export const LANDING_LOCALE_STORAGE_KEY = 'pickloupe_landing_locale';

export function resolveInitialLandingLocale(): LandingLocale {
  if (typeof window === 'undefined') return 'plain';
  try {
    const param = new URLSearchParams(window.location.search).get('lang');
    if (param === 'plain' || param === 'technical') return param;
    const saved = localStorage.getItem(LANDING_LOCALE_STORAGE_KEY);
    if (saved === 'plain' || saved === 'technical') return saved;
  } catch {
    // ignore storage restrictions
  }
  return 'plain';
}

export const LANDING_COPY: Record<LandingLocale, LandingDictionary> = {
  plain: {
    localeLabel: 'Simple',
    switcherAriaLabel: 'Choose wording style',
    switcherOptions: {
      plain: 'Simple',
      technical: 'Technical',
    },
    nav: {
      ariaLabel: 'Page sections',
      features: 'Features',
      workflow: 'How it works',
      desktopApp: 'Desktop app',
      faq: 'FAQ',
    },
    hero: {
      title: 'Pick your favorite photos without touching the folders.',
      subtitle:
        'Open a photo folder right from your computer — nothing is ever uploaded. Flip through shots on your screen or from your phone, then save only the ones you want to keep.',
      chooseFolder: 'Choose photo folder',
      desktopAppCta: 'Desktop app',
      fsNoteDefault:
        'Opens standard photo folders straight from your computer. Works even without internet once loaded.',
      fsNoteWebkitDirectory:
        'Your browser can view your folder, though it cannot copy files directly into another folder. You can still download a ZIP file or save a list of chosen photo names.',
      screenshotAlt:
        'PickLoupe photo viewer showing a landscape photo with Keep, Maybe, and Reject buttons and a thumbnail strip along the bottom',
      phoneInsetAlt:
        'PickLoupe phone remote showing a fjord photo with Keep, Maybe, and Reject buttons',
    },
    recent: {
      heading: 'Recent shoots',
      keptSuffix: 'kept',
      goalPrefix: 'goal',
      reviewedOf: (reviewed, total) => `${reviewed} of ${total} reviewed`,
      reselectHint: 'Pick folder again to continue',
      resume: 'Resume',
      removeTitle: 'Remove from recent list (keeps original photos untouched)',
    },
    inspect: {
      heading: 'Built for looking closely',
      subtitle: 'Switch between the views that make sorting hundreds of photos feel effortless.',
      tablistAriaLabel: 'PickLoupe viewing modes',
      tabs: [
        {
          id: 'compare',
          label: 'Side-by-side compare',
          title: 'Put look-alike shots next to each other',
          description:
            'View up to four photos at once or jump straight into shots taken seconds apart. Zooming and moving around stay in sync across every photo so you can easily pick the clearest smile or sharpest frame.',
          details: [
            'Zoom and pan stay matched across every photo on screen',
            'Pick one winner and reject the rest in a single click (easy to undo)',
            'Automatically groups rapid-fire shots taken within 3 seconds',
          ],
          image: '/screenshots/compare-mode.webp',
          imageAlt:
            'PickLoupe side-by-side view comparing two similar landscape photos with Keep winner buttons',
        },
        {
          id: 'remote',
          label: 'Phone remote',
          title: 'Sort photos from the couch using your phone',
          description:
            'Scan a QR code with your phone camera to control your computer screen — no phone app to install. Swipe right to keep, left to skip, or pinch to zoom in on your big display.',
          details: [
            'Swipe right to Keep, left to Reject, or up for Maybe',
            'Pinch to zoom and drag on your phone to inspect details on your computer',
            'Connects directly between your computer and phone with no cloud uploads',
          ],
          image: '/screenshots/phone-remote.webp',
          imageAlt:
            'PickLoupe phone remote showing a photo with Reject, Maybe, and Keep buttons',
          isPortrait: true,
        },
        {
          id: 'themes',
          label: 'Dark and light themes',
          title: 'Comfortable viewing day or night',
          description:
            'Switch between a calm dark background for evening sorting and a clean light look for bright rooms. Your choice is remembered automatically.',
          details: [
            'Neutral backgrounds that keep photo colors looking natural',
            'Zoom in up to 5x to check faces and fine details clearly',
            'Loads the next photos ahead of time so flipping through feels instant',
          ],
          image: '/screenshots/light-theme.webp',
          imageAlt:
            'PickLoupe viewer in light theme showing a landscape photo with Keep, Maybe, and Reject controls',
        },
      ],
    },
    workflow: {
      heading: 'From hundreds of photos to your favorites',
      subtitle:
        'PickLoupe lets you decide first and organize files at the end, so your original folders stay completely safe.',
      steps: [
        {
          number: '1',
          title: 'Open a folder on your computer',
          body: 'Pick any photo folder from your drive or memory card. Nothing is uploaded, renamed, or moved while you browse.',
        },
        {
          number: '2',
          title: 'Mark Keep, Maybe, or Reject',
          body: 'Move quickly with simple keyboard keys or swipe from your phone. Compare similar shots side by side and zoom in to check sharpness.',
        },
        {
          number: '3',
          title: 'Save only your favorites',
          body: 'When you are done, copy your kept photos into a fresh folder, download them as a single ZIP file, or save a plain list of file names.',
        },
      ],
    },
    formatsAndShortcuts: {
      formatsHeading: 'Works with phone and camera photos',
      formatsBody:
        'Whether your photos come from a phone, a mirrorless camera, or a photographer, PickLoupe shows fast previews and keeps matching high-resolution camera originals linked when you export.',
      previewLabel: 'Photo types supported',
      previewItems: ['Standard photos (JPG, PNG, WebP)', 'iPhone photos (Desktop app & Safari)'],
      rawLabel: 'Camera originals kept linked automatically',
      rawItems: ['Canon', 'Nikon', 'Sony', 'Fujifilm', 'Olympus', 'Panasonic', 'Universal DNG'],
      shortcutsHeading: 'Simple keyboard shortcuts',
      shortcutsBody:
        'Every key press marks the photo and moves to the next one automatically, and you can always undo.',
      shortcuts: [
        { keys: ['K'], action: 'Keep photo and move to next' },
        { keys: ['M'], action: 'Mark as Maybe and move to next' },
        { keys: ['R'], action: 'Reject photo and move to next' },
        { keys: ['C'], action: 'Compare photos side by side' },
        { keys: ['Z'], action: 'Zoom in or return to full view' },
        { keys: ['Ctrl', 'Z'], action: 'Undo your last choice' },
      ],
    },
    download: {
      heading: 'Use it right here or install the desktop app',
      subtitle:
        'Both keep your photos private on your own computer. Install the desktop app if you want iPhone photo previews everywhere, direct file moves, or automatic grouping of similar retakes.',
      tableHeaders: {
        capability: 'What you get',
        web: 'In browser',
        desktop: 'Desktop app',
      },
      rows: [
        { feature: 'Private on your computer (zero uploads)', web: true, desktop: true },
        { feature: 'Side-by-side compare & 5x zoom', web: true, desktop: true },
        { feature: 'Groups rapid shots & links camera originals', web: true, desktop: true },
        { feature: 'Phone remote via QR code', web: 'Direct connection', desktop: 'Same Wi-Fi' },
        { feature: 'Works without internet', web: 'After first visit', desktop: 'Always' },
        { feature: 'Export picks to folder, ZIP, or list', web: true, desktop: 'Copy, Move, List' },
        { feature: 'iPhone photo previews on Windows & Linux', web: 'Safari only', desktop: true },
        { feature: 'Smart visual grouping of similar retakes', web: false, desktop: 'Optional add-on' },
      ],
      cardHeading: 'Download desktop app',
      cardSubtitle:
        'Ready-to-run installers for Windows, macOS, and Linux. No account or extra setup needed.',
      downloadForPrefix: 'Download for',
      otherSystems: 'Other systems',
      openSourceLabel: 'Free and open source',
      releaseNotes: 'Release notes',
    },
    faq: {
      heading: 'Frequently asked questions',
      items: [
        {
          question: 'Does PickLoupe upload my photos anywhere?',
          answer:
            'No. PickLoupe reads your folder straight from your computer. Your photos never leave your device, and your original folders are not changed until you choose to export.',
        },
        {
          question: 'How does the phone remote work without installing an app?',
          answer:
            'Click Pair phone inside a shoot to show a QR code. Point your phone camera at it to open the remote right in Safari or Chrome — no app store download needed.',
        },
        {
          question: 'Can it handle both regular photos and camera originals?',
          answer:
            'Yes. PickLoupe displays fast previews for everyday photo formats (plus iPhone photos in the desktop app and Safari) and automatically keeps matching camera originals linked when you export your picks.',
        },
        {
          question: 'Should I use the browser version or download the desktop app?',
          answer:
            'Start right here in your browser if you want to sort a folder immediately with zero install. Download the desktop app if you have iPhone photos on Windows/Linux, want to move files directly, or want smart visual grouping for similar retakes.',
        },
        {
          question: 'Is PickLoupe really free?',
          answer:
            'Yes. PickLoupe is completely free and open source with no account, watermark, or subscription.',
        },
      ],
    },
    footer: {
      tagline: 'Private photo picking on your computer',
      openFolderCta: 'Open a local folder',
      sourceCode: 'Source code',
      license: 'MIT License',
    },
  },

  technical: {
    localeLabel: 'Technical',
    switcherAriaLabel: 'Choose wording style',
    switcherOptions: {
      plain: 'Simple',
      technical: 'Technical',
    },
    nav: {
      ariaLabel: 'Page sections',
      features: 'Features',
      workflow: 'Workflow',
      desktopApp: 'Desktop app',
      faq: 'FAQ',
    },
    hero: {
      title: 'Pick your favorite photos without touching the folders.',
      subtitle:
        'Open a local photo folder directly in your browser with zero uploads. Review shots side by side or from your phone over a QR code, then copy, download a ZIP, or export the filename list.',
      chooseFolder: 'Choose photo folder',
      desktopAppCta: 'Desktop app',
      fsNoteDefault:
        'Reads JPEG, PNG, and WebP locally in your browser via File System Access. Works offline as a PWA once loaded.',
      fsNoteWebkitDirectory:
        "Your browser uses webkitdirectory read-only access, so it can't write directly into another folder. You can still download a store-mode ZIP or export a TXT/CSV filename list.",
      screenshotAlt:
        'PickLoupe photo culling viewer displaying a landscape photograph with Keep, Maybe, and Reject triage controls and bottom filmstrip',
      phoneInsetAlt:
        'PickLoupe phone remote paired over QR code showing swipe triage buttons',
    },
    recent: {
      heading: 'Recent shoots',
      keptSuffix: 'kept',
      goalPrefix: 'goal',
      reviewedOf: (reviewed, total) => `${reviewed} of ${total} reviewed`,
      reselectHint: 'Re-select folder to resume',
      resume: 'Resume',
      removeTitle: 'Remove from recent list (keeps original photos untouched)',
    },
    inspect: {
      heading: 'Built for looking closely',
      subtitle: 'Switch between the tools photographers reach for on every culling pass.',
      tablistAriaLabel: 'PickLoupe viewing modes',
      tabs: [
        {
          id: 'compare',
          label: 'Side-by-side compare',
          title: 'Compare bursts and pick the sharpest frame',
          description:
            'Open up to four photos side by side or jump straight into an EXIF burst. Zooming and panning stay locked across every tile so you can inspect eyes, focus, and framing in one pass.',
          details: [
            'Synchronized zoom and pan across all visible tiles',
            'One-click Keep winner rejects the rest with single-step Ctrl+Z undo',
            'Automatic EXIF burst detection for rapid sequences taken within 3 seconds',
          ],
          image: '/screenshots/compare-mode.webp',
          imageAlt:
            'PickLoupe side-by-side compare mode displaying two similar landscape photos with synchronized zoom and Keep winner buttons',
        },
        {
          id: 'remote',
          label: 'Phone remote',
          title: 'Cull from the couch with your phone as a remote',
          description:
            'Scan a QR code from any shoot to open the remote in Safari or Chrome — no mobile app install required. Swipe to mark Keep, Maybe, or Reject, or pinch to zoom and watch the desktop viewer mirror your region live.',
          details: [
            'Swipe right to Keep, left to Reject, or up for Maybe',
            'Two-finger pinch and one-finger pan mirrored to your large screen',
            'Direct peer-to-peer WebRTC DataChannels in the browser or local LAN WebSocket on desktop',
          ],
          image: '/screenshots/phone-remote.webp',
          imageAlt:
            'PickLoupe phone remote interface showing a fjord photograph with Reject, Maybe, and Keep triage buttons',
          isPortrait: true,
        },
        {
          id: 'themes',
          label: 'Dark and light themes',
          title: 'Color-neutral darkroom or daylight viewing',
          description:
            'Switch between a calibrated darkroom canvas for late-night culling and a clean neutral light theme for daytime review. Your preference persists in local storage.',
          details: [
            'Neutral warm charcoal and daylight surfaces that avoid color cast',
            'Full-resolution background decoding when zooming in up to 500%',
            'Preloads adjacent frames so arrow-key browsing stays instant',
          ],
          image: '/screenshots/light-theme.webp',
          imageAlt:
            'PickLoupe photo culling viewer in light theme showing a landscape photograph with triage controls and filmstrip',
        },
      ],
    },
    workflow: {
      heading: 'From a full memory card to your final picks',
      subtitle:
        'PickLoupe separates triage state from filesystem operations so you can cull a shoot non-destructively and export once at the end.',
      steps: [
        {
          number: '1',
          title: 'Open a local folder',
          body: 'Point PickLoupe at a shoot on your drive. Thumbnails, companion RAW pairing, and EXIF bursts index locally while your source folder stays untouched.',
        },
        {
          number: '2',
          title: 'Triage on desktop or phone',
          body: 'Move through hundreds of shots with single-key shortcuts or pair your phone over a QR code. Compare near-duplicates side by side and inspect sharpness up to 500%.',
        },
        {
          number: '3',
          title: 'Export only what you keep',
          body: 'When you finish, copy your kept photos (and paired RAWs) into a target folder, download a store-mode ZIP archive, or export a TXT or CSV filename list.',
        },
      ],
    },
    formatsAndShortcuts: {
      formatsHeading: 'Built for real camera folders',
      formatsBody:
        'Shoot RAW+JPEG? PickLoupe decodes the fast JPEG preview and keeps the matching RAW file linked automatically so both move or copy together on export.',
      previewLabel: 'Decoded preview formats',
      previewItems: ['JPEG', 'PNG', 'WebP', 'HEIC (Desktop & Safari)'],
      rawLabel: 'Paired companion RAW formats',
      rawItems: ['CR2', 'CR3', 'NEF', 'ARW', 'DNG', 'RAF', 'ORF', 'RW2'],
      shortcutsHeading: 'Keep your hands on the keyboard',
      shortcutsBody:
        'Every triage action advances automatically, and every decision — including keeping a burst winner — is undoable.',
      shortcuts: [
        { keys: ['K'], action: 'Mark Keep and advance' },
        { keys: ['M'], action: 'Mark Maybe and advance' },
        { keys: ['R'], action: 'Mark Reject and advance' },
        { keys: ['C'], action: 'Toggle side-by-side compare' },
        { keys: ['Z'], action: 'Toggle Fit and 200% zoom' },
        { keys: ['Ctrl', 'Z'], action: 'Undo last triage or winner pick' },
      ],
    },
    download: {
      heading: 'Use it in the browser or install the desktop app',
      subtitle:
        'Both run 100% locally on your machine with the same interface. Install the native Electron app when you want HEIC decoding, direct Move exports, LAN Wi-Fi pairing, or local DINOv2 visual clustering.',
      tableHeaders: {
        capability: 'Capability',
        web: 'Web PWA',
        desktop: 'Desktop app',
      },
      rows: [
        { feature: 'Local-first privacy (zero uploads)', web: true, desktop: true },
        { feature: 'Side-by-side compare & 500% zoom', web: true, desktop: true },
        { feature: 'EXIF burst detection & RAW pairing', web: true, desktop: true },
        { feature: 'Phone remote over QR code', web: 'Peer-to-peer WebRTC', desktop: 'Local LAN Wi-Fi' },
        { feature: 'Offline support', web: 'Installable PWA', desktop: 'Native app' },
        { feature: 'Export: Copy, store-mode ZIP, TXT/CSV', web: true, desktop: 'Copy, Move, List' },
        { feature: 'HEIC / HEIF previews on all OSes', web: 'Safari only', desktop: true },
        { feature: 'Local DINOv2 smart visual grouping', web: false, desktop: 'Optional add-on' },
      ],
      cardHeading: 'Download desktop app',
      cardSubtitle:
        'Native installers for Windows, macOS, and Linux. No Node.js or account required.',
      downloadForPrefix: 'Download for',
      otherSystems: 'Other systems',
      openSourceLabel: 'Free and open source (MIT)',
      releaseNotes: 'Release notes',
    },
    faq: {
      heading: 'Frequently asked questions',
      items: [
        {
          question: 'Does PickLoupe upload my photos to the cloud?',
          answer:
            'No. PickLoupe reads folders directly from your drive in the browser or desktop app. Your photos never leave your computer, and original folders remain untouched until you explicitly export.',
        },
        {
          question: 'How does the phone remote work without installing a mobile app?',
          answer:
            'Click Pair phone inside a shoot to display a QR code. Scan it with your phone camera to open the remote in Safari or Chrome. In the Web PWA it connects peer-to-peer over WebRTC DataChannels; in the Desktop app it connects directly over local LAN WebSockets.',
        },
        {
          question: 'Which photo and RAW formats are supported?',
          answer:
            'PickLoupe decodes JPEG, PNG, and WebP in all browsers, plus HEIC in the Desktop app and Safari. Companion RAW files (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2) are automatically paired with their JPEG counterparts and included when you export.',
        },
        {
          question: 'What is the difference between the Web PWA and the Desktop app?',
          answer:
            'The Web PWA runs immediately in your browser with offline OPFS/IndexedDB caching, side-by-side compare, EXIF burst grouping, WebRTC phone pairing, and copy/ZIP/list exports. The Desktop app for Windows, macOS, and Linux adds HEIC previews, direct Move exports, LAN Wi-Fi pairing, and optional local DINOv2 visual grouping.',
        },
        {
          question: 'Is PickLoupe free and open source?',
          answer:
            'Yes. PickLoupe is MIT-licensed, free to use with no account or subscription, and its full source code is available on GitHub.',
        },
      ],
    },
    footer: {
      tagline: 'Local-first photo culling',
      openFolderCta: 'Open a local folder',
      sourceCode: 'Source code',
      license: 'MIT License',
    },
  },
};
