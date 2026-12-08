import { CreatePasteForm } from "@/components/CreatePasteForm";
import { Navbar } from "@/components/Navbar";

export default function HomePage() {
  return (
    <>
      <Navbar />
      <main className="main-content">
        <section className="hero">
          <div className="hero-eyebrow">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span>Atomic TTL &amp; View Limits</span>
            <span>·</span>
            <span>Zero-XSS Output</span>
          </div>
          <h1 className="hero-title">Share text that vanishes on your terms.</h1>
          <p className="hero-subtitle">
            Create instant, shareable snippets backed by atomic view-count
            enforcement and precision time-to-live expiration.
          </p>
        </section>

        <CreatePasteForm />

        <section className="bento-grid" aria-label="Architecture Highlights">
          <article className="bento-card glass-reactive">
            <div className="bento-icon" aria-hidden="true">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
              </svg>
            </div>
            <h2 className="bento-title">Concurrency-Safe Views</h2>
            <p className="bento-desc">
              Atomic Lua evaluation and locked storage ensure bursts never
              over-serve pastes or yield negative view counts.
            </p>
          </article>

          <article className="bento-card glass-reactive">
            <div className="bento-icon" aria-hidden="true">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
            </div>
            <h2 className="bento-title">Dual-Trigger Expiry</h2>
            <p className="bento-desc">
              Combine TTL deadlines and view caps seamlessly — the paste locks
              the moment either threshold is reached.
            </p>
          </article>

          <article className="bento-card glass-reactive">
            <div className="bento-icon" aria-hidden="true">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
            </div>
            <h2 className="bento-title">Escaped SSR Output</h2>
            <p className="bento-desc">
              Server-rendered snippets escape HTML entities strictly inside{" "}
              <code>&lt;pre&gt;</code> blocks to prevent script execution.
            </p>
          </article>
        </section>
      </main>
    </>
  );
}
