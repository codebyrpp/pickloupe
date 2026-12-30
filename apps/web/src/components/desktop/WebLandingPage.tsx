import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  FolderOpen,
  Loader2,
  Minus,
  Moon,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import type { SessionSummary } from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';
import {
  LANDING_COPY,
  LANDING_LOCALE_STORAGE_KEY,
  resolveInitialLandingLocale,
  type LandingLocale,
  type ShowcaseTabId,
} from '../../i18n/landingCopy';
import {
  buildFallbackRelease,
  detectDesktopPlatform,
  fetchLatestReleaseInstallers,
  formatInstallerSize,
  type DesktopPlatform,
  type InstallerAsset,
  type ReleaseInstallers,
} from '../../releaseLinks';
import { GITHUB_REPO_URL, GitHubIcon } from './GitHubIcon';

export interface WebLandingPageProps {
  sessions: SessionSummary[];
  opening: boolean;
  error: string | null;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenFolder: (folderPath: string) => void;
  onPickNativeFolder?: () => void;
  onOpenFilesFromInput?: (files: FileList) => void;
  onDeleteSession: (id: string) => void;
}

const PLATFORM_ORDER: DesktopPlatform[] = ['windows', 'macos', 'linux'];
const EASTER_EGG_TAPS = 5;
const EASTER_EGG_WINDOW_MS = 2200;

function renderComparisonCell(value: string | boolean) {
  if (value === true) {
    return (
      <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--keep)' }}>
        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="sr-only">Included</span>
      </span>
    );
  }
  if (value === false) {
    return (
      <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--ink-muted)' }}>
        <Minus className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="sr-only">Not available</span>
      </span>
    );
  }
  return (
    <span className="text-xs sm:text-sm" style={{ color: 'var(--ink-secondary)' }}>
      {value}
    </span>
  );
}

export function WebLandingPage({
  sessions,
  opening,
  error,
  theme,
  onToggleTheme,
  onOpenSettings,
  onOpenFolder,
  onPickNativeFolder,
  onOpenFilesFromInput,
  onDeleteSession,
}: WebLandingPageProps) {
  const runtime = useRuntime();
  const { capabilities } = runtime;
  const dirInputRef = useRef<HTMLInputElement | null>(null);

  const [locale, setLocale] = useState<LandingLocale>(() => resolveInitialLandingLocale());
  const [localeToast, setLocaleToast] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ShowcaseTabId>('compare');
  const [release, setRelease] = useState<ReleaseInstallers>(() => buildFallbackRelease());
  const detectedPlatform = useMemo(() => detectDesktopPlatform(), []);
  const logoTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, locale);
    } catch {
      // ignore storage restrictions
    }
  }, [locale]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleLogoTap = (e: MouseEvent<HTMLAnchorElement>) => {
    const now = Date.now();
    const state = logoTapRef.current;
    if (now - state.lastAt > EASTER_EGG_WINDOW_MS) {
      state.count = 1;
    } else {
      state.count += 1;
    }
    state.lastAt = now;

    if (state.count >= EASTER_EGG_TAPS) {
      e.preventDefault();
      state.count = 0;
      const next: LandingLocale = locale === 'plain' ? 'technical' : 'plain';
      setLocale(next);
      setLocaleToast(
        next === 'technical' ? 'Technical mode unlocked' : 'Back to simple language'
      );
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setLocaleToast(null);
      }, 2800);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void fetchLatestReleaseInstallers(controller.signal).then((latest) => {
      if (latest) setRelease(latest);
    });
    return () => controller.abort();
  }, []);

  const copy = LANDING_COPY[locale];

  const primaryAsset: InstallerAsset | null = detectedPlatform
    ? release.assets[detectedPlatform]
    : null;

  const secondaryAssets: InstallerAsset[] = useMemo(() => {
    return PLATFORM_ORDER.filter((p) => p !== detectedPlatform).map((p) => release.assets[p]);
  }, [detectedPlatform, release]);

  const handleChooseFolder = () => {
    if (capabilities.canPickNativeFolder && onPickNativeFolder) {
      onPickNativeFolder();
      return;
    }
    if (capabilities.fsMode === 'webkitdirectory') {
      dirInputRef.current?.click();
    }
  };

  const currentTab =
    copy.inspect.tabs.find((t) => t.id === activeTab) ?? copy.inspect.tabs[0];
  const heroScreenshot =
    theme === 'light' ? '/screenshots/light-theme.webp' : '/screenshots/desktop-viewer.webp';

  return (
    <div className="flex min-h-full flex-col">
      {/* Sticky navigation header */}
      <header
        className="sticky top-0 z-30 w-full border-b backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 88%, transparent)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-3.5">
          <a href="#top" onClick={handleLogoTap} className="flex items-center gap-2.5 select-none">
            <img
              src="/favicon.svg"
              alt="PickLoupe logo"
              width={28}
              height={28}
              className="h-7 w-7 shrink-0 rounded-lg border"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <span className="text-base font-semibold tracking-tight">PickLoupe</span>
          </a>

          <nav aria-label={copy.nav.ariaLabel} className="hidden items-center gap-7 text-sm md:flex">
            <a
              href="#inspect"
              className="transition-colors hover:text-[var(--ink-primary)]"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {copy.nav.features}
            </a>
            <a
              href="#workflow"
              className="transition-colors hover:text-[var(--ink-primary)]"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {copy.nav.workflow}
            </a>
            <a
              href="#download"
              className="transition-colors hover:text-[var(--ink-primary)]"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {copy.nav.desktopApp}
            </a>
            <a
              href="#faq"
              className="transition-colors hover:text-[var(--ink-primary)]"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {copy.nav.faq}
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border p-2 transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
              aria-label="View PickLoupe on GitHub"
              title="View on GitHub"
            >
              <GitHubIcon className="h-4 w-4" />
            </a>

            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-lg border p-2 transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
              title="Settings"
              aria-label="Settings"
            >
              <Settings className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              className="rounded-lg border p-2 transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="launcher-reveal flex-1">
        {/* Hero: Darkroom tool-first split */}
        <section className="mx-auto w-full max-w-6xl px-6 pt-10 pb-16 sm:pt-14 sm:pb-24">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left column: Value proposition + live browser launcher */}
            <div className="lg:col-span-5">
              <h1
                className="mb-4 font-semibold tracking-[-0.032em]"
                style={{
                  fontSize: 'clamp(2.25rem, 4.1vw, 3.35rem)',
                  lineHeight: 1.06,
                }}
              >
                {copy.hero.title}
              </h1>

              <p
                className="mb-7 max-w-[46ch] text-base leading-relaxed"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {copy.hero.subtitle}
              </p>

              {/* Precision viewfinder launcher stage */}
              <div
                className="loupe-frame rounded-xl border p-6 sm:p-7"
                style={{
                  backgroundColor: 'var(--bg-stage)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <span className="loupe-corner loupe-corner-tl" aria-hidden="true" />
                <span className="loupe-corner loupe-corner-tr" aria-hidden="true" />
                <span className="loupe-corner loupe-corner-bl" aria-hidden="true" />
                <span className="loupe-corner loupe-corner-br" aria-hidden="true" />

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={opening}
                    onClick={handleChooseFolder}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--accent-warm)',
                      color: 'var(--accent-ink)',
                    }}
                  >
                    {opening ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FolderOpen className="h-4 w-4" />
                    )}
                    {copy.hero.chooseFolder}
                  </button>

                  <a
                    href="#download"
                    className="inline-flex items-center gap-1.5 rounded-lg border px-4 py-3 text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)]"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    <Download className="h-4 w-4" style={{ color: 'var(--ink-secondary)' }} />
                    {copy.hero.desktopAppCta}
                  </a>

                  <input
                    ref={dirInputRef}
                    type="file"
                    multiple
                    webkitdirectory=""
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0 && onOpenFilesFromInput) {
                        onOpenFilesFromInput(e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />
                </div>

                {error && (
                  <p className="mt-3 text-sm" style={{ color: 'var(--reject)' }}>
                    {error}
                  </p>
                )}

                <p
                  className="mt-5 border-t pt-4 text-xs leading-relaxed"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--ink-muted)',
                  }}
                >
                  {capabilities.fsMode === 'webkitdirectory'
                    ? copy.hero.fsNoteWebkitDirectory
                    : copy.hero.fsNoteDefault}
                </p>
              </div>
            </div>

            {/* Right column: Calibrated light-table preview with overlapping phone remote */}
            <div className="relative lg:col-span-7">
              <div
                className="overflow-hidden rounded-xl border"
                style={{
                  backgroundColor: 'var(--bg-stage)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: 'var(--shadow-popover)',
                }}
              >
                <img
                  src={heroScreenshot}
                  alt={copy.hero.screenshotAlt}
                  width={1440}
                  height={900}
                  fetchPriority="high"
                  className="block h-auto w-full"
                />
              </div>

              {/* Paired phone remote inset */}
              <div
                className="hidden w-[25%] max-w-[168px] overflow-hidden rounded-2xl border p-1 sm:block"
                style={{
                  position: 'absolute',
                  right: '-10px',
                  bottom: '-22px',
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: '0 22px 48px rgba(0, 0, 0, 0.55)',
                }}
              >
                <img
                  src="/screenshots/phone-remote.webp"
                  alt={copy.hero.phoneInsetAlt}
                  width={360}
                  height={760}
                  className="block h-auto w-full rounded-xl"
                />
              </div>
            </div>
          </div>

          {/* Returning user: Recent shoots immediately accessible */}
          {sessions.length > 0 && (
            <section aria-label={copy.recent.heading} className="mt-14">
              <h2
                className="mb-3 text-sm font-medium"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {copy.recent.heading}
              </h2>
              <div className="space-y-2.5">
                {sessions.map((s) => {
                  const total = Math.max(s.counts.total, 1);
                  const keepPct = (s.counts.keep / total) * 100;
                  const maybePct = (s.counts.maybe / total) * 100;
                  const rejectPct = (s.counts.reject / total) * 100;
                  const reviewed = s.counts.keep + s.counts.maybe + s.counts.reject;
                  return (
                    <div
                      key={s.id}
                      className="group flex items-center gap-4 rounded-xl border p-4 transition-colors"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <span className="truncate font-semibold">{s.name}</span>
                          <span
                            className="tabular text-xs"
                            style={{ color: 'var(--ink-secondary)' }}
                          >
                            {s.counts.keep} {copy.recent.keptSuffix}
                            {s.targetCount ? ` / ${s.targetCount} ${copy.recent.goalPrefix}` : ''}
                          </span>
                          <span
                            className="tabular text-xs"
                            style={{ color: 'var(--ink-muted)' }}
                          >
                            {copy.recent.reviewedOf(reviewed, s.counts.total)}
                          </span>
                          {!s.exists && (
                            <span className="text-xs" style={{ color: 'var(--reject)' }}>
                              {copy.recent.reselectHint}
                            </span>
                          )}
                        </div>
                        <p
                          className="mb-2.5 truncate text-xs"
                          style={{ color: 'var(--ink-muted)' }}
                        >
                          {s.folderPath}
                        </p>
                        <div
                          className="flex h-1.5 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: 'var(--bg-elevated)' }}
                        >
                          <div style={{ width: `${keepPct}%`, backgroundColor: 'var(--keep)' }} />
                          <div style={{ width: `${maybePct}%`, backgroundColor: 'var(--maybe)' }} />
                          <div
                            style={{ width: `${rejectPct}%`, backgroundColor: 'var(--reject)' }}
                          />
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!s.exists || opening}
                          onClick={() => onOpenFolder(s.id)}
                          className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                          style={{
                            borderColor: 'var(--border-strong)',
                            color: 'var(--ink-primary)',
                          }}
                        >
                          {copy.recent.resume}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSession(s.id)}
                          className="rounded-lg p-2 transition-colors hover:bg-[var(--bg-elevated)]"
                          style={{ color: 'var(--ink-muted)' }}
                          title={copy.recent.removeTitle}
                          aria-label={`Remove ${s.name} from recent shoots`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </section>

        {/* Interactive Light-Table Feature Inspection */}
        <section
          id="inspect"
          className="border-t py-16 sm:py-24"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-stage)',
          }}
        >
          <div className="mx-auto w-full max-w-6xl px-6">
            <div className="mb-8 flex flex-col justify-between gap-6 md:flex-row md:items-end">
              <div className="max-w-xl">
                <h2 className="mb-2.5 text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
                  {copy.inspect.heading}
                </h2>
                <p
                  className="text-sm leading-relaxed sm:text-base"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {copy.inspect.subtitle}
                </p>
              </div>

              <div
                role="tablist"
                aria-label={copy.inspect.tablistAriaLabel}
                className="inline-flex flex-wrap gap-1.5 rounded-lg border p-1"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {copy.inspect.tabs.map((tab) => {
                  const selected = tab.id === activeTab;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      id={`tab-${tab.id}`}
                      aria-selected={selected}
                      aria-controls={`panel-${tab.id}`}
                      onClick={() => setActiveTab(tab.id)}
                      className="rounded-md px-3.5 py-2 text-xs font-medium transition-colors sm:text-sm"
                      style={
                        selected
                          ? {
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--ink-primary)',
                            }
                          : {
                              color: 'var(--ink-secondary)',
                            }
                      }
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              role="tabpanel"
              id={`panel-${currentTab.id}`}
              aria-labelledby={`tab-${currentTab.id}`}
              className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10"
            >
              <div className="lg:col-span-8">
                <div
                  className={`overflow-hidden rounded-xl border ${
                    currentTab.isPortrait ? 'flex justify-center py-8' : ''
                  }`}
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <img
                    src={currentTab.image}
                    alt={currentTab.imageAlt}
                    loading="lazy"
                    className={
                      currentTab.isPortrait
                        ? 'h-auto w-[260px] rounded-2xl border shadow-2xl sm:w-[290px]'
                        : 'block h-auto w-full'
                    }
                    style={
                      currentTab.isPortrait ? { borderColor: 'var(--border-strong)' } : undefined
                    }
                  />
                </div>
              </div>

              <div className="lg:col-span-4">
                <h3 className="mb-3 text-xl font-semibold tracking-tight">{currentTab.title}</h3>
                <p
                  className="mb-5 text-sm leading-relaxed sm:text-base"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {currentTab.description}
                </p>
                <ul className="space-y-3 text-sm" style={{ color: 'var(--ink-primary)' }}>
                  {currentTab.details.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{ color: 'var(--accent-warm)' }}
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Chronological 3-step culling workflow */}
        <section
          id="workflow"
          className="border-t py-16 sm:py-24"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="mx-auto w-full max-w-6xl px-6">
            <div className="mb-12 max-w-xl">
              <h2 className="mb-2.5 text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
                {copy.workflow.heading}
              </h2>
              <p
                className="text-sm leading-relaxed sm:text-base"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {copy.workflow.subtitle}
              </p>
            </div>

            <ol className="grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-10">
              {copy.workflow.steps.map((step) => (
                <li
                  key={step.number}
                  className="border-t pt-5"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <span
                    className="tabular mb-3 block text-sm font-semibold"
                    style={{ color: 'var(--accent-warm)' }}
                  >
                    {step.number}
                  </span>
                  <h3 className="mb-2 text-lg font-semibold tracking-tight">{step.title}</h3>
                  <p
                    className="max-w-[38ch] text-sm leading-relaxed"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Formats & keyboard shortcuts */}
        <section
          id="formats"
          className="border-t py-16 sm:py-20"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
          }}
        >
          <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-12 px-6 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <h2 className="mb-3 text-2xl font-semibold tracking-[-0.025em]">
                {copy.formatsAndShortcuts.formatsHeading}
              </h2>
              <p
                className="mb-6 max-w-[50ch] text-sm leading-relaxed sm:text-base"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {copy.formatsAndShortcuts.formatsBody}
              </p>

              <div className="space-y-4">
                <div>
                  <h3
                    className="mb-2 text-xs font-medium"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    {copy.formatsAndShortcuts.previewLabel}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {copy.formatsAndShortcuts.previewItems.map((fmt) => (
                      <span
                        key={fmt}
                        className="rounded-md border px-2.5 py-1 text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--ink-primary)',
                        }}
                      >
                        {fmt}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <h3
                    className="mb-2 text-xs font-medium"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    {copy.formatsAndShortcuts.rawLabel}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {copy.formatsAndShortcuts.rawItems.map((fmt) => (
                      <span
                        key={fmt}
                        className="tabular rounded-md border px-2.5 py-1 text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        {fmt}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <h2 className="mb-3 text-2xl font-semibold tracking-[-0.025em]">
                {copy.formatsAndShortcuts.shortcutsHeading}
              </h2>
              <p
                className="mb-5 max-w-[50ch] text-sm leading-relaxed sm:text-base"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {copy.formatsAndShortcuts.shortcutsBody}
              </p>

              <dl
                className="divide-y rounded-xl border"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {copy.formatsAndShortcuts.shortcuts.map((item) => (
                  <div
                    key={item.action}
                    className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <dt style={{ color: 'var(--ink-secondary)' }}>{item.action}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {item.keys.map((key) => (
                        <kbd
                          key={key}
                          className="inline-flex min-w-[26px] items-center justify-center rounded border px-2 py-0.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-strong)',
                            color: 'var(--ink-primary)',
                          }}
                        >
                          {key}
                        </kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        {/* Web vs. Desktop comparison + Direct desktop installers */}
        <section
          id="download"
          className="border-t py-16 sm:py-24"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="mx-auto w-full max-w-6xl px-6">
            <div className="mb-10 max-w-2xl">
              <h2 className="mb-2.5 text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
                {copy.download.heading}
              </h2>
              <p
                className="text-sm leading-relaxed sm:text-base"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {copy.download.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
              {/* Comparison table */}
              <div
                className="overflow-x-auto rounded-xl border lg:col-span-7"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr
                      className="border-b"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-stage)',
                      }}
                    >
                      <th className="px-4 py-3 font-semibold">
                        {copy.download.tableHeaders.capability}
                      </th>
                      <th className="px-4 py-3 font-semibold">
                        {copy.download.tableHeaders.web}
                      </th>
                      <th className="px-4 py-3 font-semibold">
                        {copy.download.tableHeaders.desktop}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {copy.download.rows.map((row) => (
                      <tr key={row.feature} style={{ borderColor: 'var(--border-subtle)' }}>
                        <td className="px-4 py-3 font-medium">{row.feature}</td>
                        <td className="px-4 py-3">{renderComparisonCell(row.web)}</td>
                        <td className="px-4 py-3">{renderComparisonCell(row.desktop)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Direct desktop installer downloads */}
              <aside
                aria-label={copy.download.cardHeading}
                className="flex flex-col justify-between rounded-xl border p-6 sm:p-7 lg:col-span-5"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div>
                  <div className="mb-2 flex items-baseline justify-between gap-3">
                    <h3 className="text-lg font-semibold tracking-tight">
                      {copy.download.cardHeading}
                    </h3>
                    <span
                      className="tabular text-xs font-medium"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {release.version}
                    </span>
                  </div>

                  <p
                    className="mb-5 text-sm leading-relaxed"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    {copy.download.cardSubtitle}
                  </p>

                  {primaryAsset && (
                    <a
                      href={primaryAsset.url}
                      download={primaryAsset.filename}
                      className="mb-4 flex items-center justify-between gap-3 rounded-lg border px-4 py-3 transition-colors hover:bg-[var(--bg-elevated)]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--ink-primary)',
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Download
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--accent-warm)' }}
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">
                            {copy.download.downloadForPrefix} {primaryAsset.label}
                          </span>
                          <span
                            className="block truncate text-xs"
                            style={{ color: 'var(--ink-secondary)' }}
                          >
                            {primaryAsset.archLabel}
                          </span>
                        </span>
                      </span>
                      <span
                        className="tabular shrink-0 text-xs font-medium"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        {formatInstallerSize(primaryAsset.sizeBytes)
                          ? `${primaryAsset.extension} (${formatInstallerSize(primaryAsset.sizeBytes)})`
                          : primaryAsset.extension}
                      </span>
                    </a>
                  )}

                  <div>
                    {primaryAsset && (
                      <p
                        className="mb-1.5 text-xs font-medium"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        {copy.download.otherSystems}
                      </p>
                    )}
                    <div
                      className="divide-y rounded-lg border"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: primaryAsset ? 'transparent' : 'var(--bg-canvas)',
                      }}
                    >
                      {secondaryAssets.map((asset) => {
                        const sizeLabel = formatInstallerSize(asset.sizeBytes);
                        return (
                          <a
                            key={asset.platform}
                            href={asset.url}
                            download={asset.filename}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors hover:bg-[var(--bg-elevated)]"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--ink-primary)',
                            }}
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <Download
                                className="h-3.5 w-3.5 shrink-0"
                                style={{ color: 'var(--ink-secondary)' }}
                              />
                              <span className="font-medium">{asset.label}</span>
                              <span
                                className="truncate text-xs"
                                style={{ color: 'var(--ink-muted)' }}
                              >
                                {asset.archLabel}
                              </span>
                            </span>
                            <span
                              className="tabular shrink-0 text-xs"
                              style={{ color: 'var(--ink-secondary)' }}
                            >
                              {sizeLabel ? `${asset.extension} (${sizeLabel})` : asset.extension}
                            </span>
                          </a>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div
                  className="mt-5 flex items-center justify-between border-t pt-3.5 text-xs"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span style={{ color: 'var(--ink-muted)' }}>{copy.download.openSourceLabel}</span>
                  <a
                    href={release.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium transition-colors hover:underline"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    {copy.download.releaseNotes}
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                </div>
              </aside>
            </div>
          </div>
        </section>

        {/* Frequently asked questions */}
        <section
          id="faq"
          className="border-t py-16 sm:py-24"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-stage)',
          }}
        >
          <div className="mx-auto w-full max-w-4xl px-6">
            <h2 className="mb-8 text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
              {copy.faq.heading}
            </h2>

            <div
              className="divide-y border-y"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {copy.faq.items.map((item) => (
                <details
                  key={item.question}
                  className="faq-item group py-4"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <summary className="flex cursor-pointer items-center justify-between gap-4 text-left text-base font-medium">
                    <span>{item.question}</span>
                    <ChevronDown
                      className="faq-chevron h-4 w-4 shrink-0 transition-transform"
                      style={{ color: 'var(--ink-muted)' }}
                      aria-hidden="true"
                    />
                  </summary>
                  <p
                    className="mt-3 max-w-[66ch] text-sm leading-relaxed"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    {item.answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Quiet footer */}
      <footer
        className="border-t py-8"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col items-start justify-between gap-4 px-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5 text-sm">
            <img
              src="/favicon.svg"
              alt=""
              width={20}
              height={20}
              aria-hidden="true"
              className="h-5 w-5 rounded"
            />
            <span className="font-medium">PickLoupe</span>
            <span style={{ color: 'var(--ink-muted)' }}>{copy.footer.tagline}</span>
          </div>

          <div
            className="flex flex-wrap items-center gap-5 text-sm"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <button
              type="button"
              onClick={handleChooseFolder}
              className="font-medium transition-colors hover:text-[var(--ink-primary)]"
              style={{ color: 'var(--accent-warm)' }}
            >
              {copy.footer.openFolderCta}
            </button>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[var(--ink-primary)]"
            >
              {copy.footer.sourceCode}
            </a>
            <a
              href={`${GITHUB_REPO_URL}/blob/main/LICENSE`}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[var(--ink-primary)]"
            >
              {copy.footer.license}
            </a>
          </div>
        </div>
      </footer>
      {/* Quiet easter egg confirmation toast */}
      {localeToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border px-4 py-2 text-xs font-medium shadow-lg"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--accent-warm)',
            color: 'var(--ink-primary)',
          }}
        >
          {localeToast}
        </div>
      )}
    </div>
  );
}
