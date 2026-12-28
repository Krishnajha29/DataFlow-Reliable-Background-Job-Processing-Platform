import { useEffect, useState } from 'react';
import { apiRequest, getToken, setToken } from './api/client.js';
import Layout from './components/Layout.jsx';
import AuthPage from './pages/AuthPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(Boolean(getToken()));

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    apiRequest('/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setToken(null))
      .finally(() => setCheckingSession(false));
  }, []);

  if (checkingSession) {
    return <div className="center-loading">Loading DataFlow...</div>;
  }

  if (!user) {
    return <AuthPage onAuthenticated={setUser} />;
  }

  return (
    <Layout
      user={user}
      onLogout={() => {
        setToken(null);
        setUser(null);
      }}
    >
      <DashboardPage />
    </Layout>
  );
}
