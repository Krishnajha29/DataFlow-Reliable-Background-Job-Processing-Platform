export default function Layout({ user, onLogout, children }) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark">DF</span>
            <span>DataFlow</span>
          </div>
          <div className="topbar-user">
            <span>{user?.name}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onLogout}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="main-container">{children}</main>
    </div>
  );
}
