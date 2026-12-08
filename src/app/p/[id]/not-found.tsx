import Link from "next/link";
import { Navbar } from "@/components/Navbar";

export default function PasteNotFound() {
  return (
    <>
      <Navbar showNewPasteAction />
      <main className="main-content">
        <section className="empty-state glass-reactive" role="alert">
          <div className="empty-icon-wrap" aria-hidden="true">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </div>
          <span className="empty-code">HTTP 404 · Unavailable</span>
          <h1 className="empty-title">This paste is no longer available</h1>
          <p className="empty-desc">
            The link may be invalid, its time-to-live (TTL) may have expired, or
            it may have reached its maximum view limit.
          </p>
          <Link href="/" className="btn btn-primary">
            Create a New Paste
          </Link>
        </section>
      </main>
    </>
  );
}
