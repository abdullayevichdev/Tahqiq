import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import './i18n';
import { Toaster } from 'react-hot-toast';
import { HelmetProvider } from 'react-helmet-async';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { WelcomeCelebration } from './components/WelcomeCelebration';
import { Home } from './pages/Home';
import { Article } from './pages/Article';
import { Category } from './pages/Category';
import { About } from './pages/About';
import { Contact } from './pages/Contact';
import { Glossary } from './pages/Glossary';
import { Profile } from './pages/Profile';
import { SubmitArticle } from './pages/SubmitArticle';
import { Privacy } from './pages/Privacy';
import { Terms } from './pages/Terms';
import { User } from './types';
import { logOut } from './lib/firebase';
import { apiFetch, setAuthToken } from './lib/api';
import { useSwipeNavigation } from './hooks/useSwipeNavigation';

// The admin panel (and its PDF export library) is only downloaded when visited
const Admin = lazy(() => import('./pages/Admin').then(m => ({ default: m.Admin })));
const PageSpinner = () => (
  <div className="min-h-[60vh] flex items-center justify-center">
    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-gold"></div>
  </div>
);

function AnimatedRoutes({ user, onLogout }: { user: User | null, onLogout: () => void }) {
  const location = useLocation();
  useSwipeNavigation();

  return (
    <AnimatePresence mode="wait">
      {/* @ts-ignore */}
      <Routes location={location} key={location.pathname}>
        <Route path="/" element={<Home user={user} />} />
        <Route path="/article/:id" element={<Article user={user} />} />
        <Route path="/category/:id" element={<Category />} />
        <Route path="/about" element={<About />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/glossary" element={<Glossary />} />
        <Route path="/admin" element={<Suspense fallback={<PageSpinner />}><Admin user={user} /></Suspense>} />
        <Route path="/profile" element={<Profile user={user} onLogout={onLogout} />} />
        <Route path="/submit-article" element={<SubmitArticle user={user} />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </AnimatePresence>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    document.documentElement.classList.remove('dark');
  }, []);

  const fetchUser = async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    try {
      const res = await apiFetch('/api/auth/me', {
        headers: { 'Accept': 'application/json' },
        signal: controller.signal
      });
      if (res.ok) {
        const data = await res.json();
        setUser(data);
      } else {
        // Session is missing or expired: clear the stored token
        if (res.status === 401 || res.status === 403) {
          setAuthToken(null);
        }
        setUser(null);
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        console.warn('Fetch user timed out after 30s');
      } else {
        console.error('Fetch user error:', err);
      }
      setUser(null);
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUser();

    // Pages (e.g. Article) announce a successful login so the user is reloaded
    const handleMessage = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        fetchUser();
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      console.error('Server logout error:', e);
    }
    try {
      await logOut();
    } catch (e) {
      console.error('Firebase sign-out error:', e);
    }
    setAuthToken(null);
    setUser(null);
  };

  return (
    <HelmetProvider>
      <Router>
        <Toaster position="top-right" />
        <WelcomeCelebration />
        <div className="min-h-screen flex flex-col bg-white transition-colors duration-500">
          <Header user={user} onLogout={handleLogout} onLoginSuccess={fetchUser} />
          <main className="flex-grow">
            {loading ? (
              <div className="min-h-[60vh] flex items-center justify-center">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-gold"></div>
              </div>
            ) : (
              <AnimatedRoutes user={user} onLogout={handleLogout} />
            )}
          </main>
          <Footer />
        </div>
      </Router>
    </HelmetProvider>
  );
}
