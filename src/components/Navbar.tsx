import Link from "next/link";

interface NavbarProps {
  showNewPasteAction?: boolean;
}

export function Navbar({ showNewPasteAction = false }: NavbarProps) {
  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link href="/" className="brand-link">
          <span className="brand-logo" aria-hidden="true">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="16 18 22 12 16 6" />
              <polyline points="8 6 2 12 8 18" />
            </svg>
          </span>
          <span className="brand-name">Pastebin-Lite</span>
        </Link>

        {showNewPasteAction && (
          <div className="navbar-actions">
            <Link href="/" className="btn btn-primary btn-sm">
              + New Paste
            </Link>
          </div>
        )}
      </div>
    </header>
  );
}
