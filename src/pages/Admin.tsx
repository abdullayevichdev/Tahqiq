import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Lock, RefreshCw, Users, Activity, FileText, Send, LogOut, Search, Download, Trash2, X, CheckCircle, XCircle, Eye, MessageSquare, Sparkles, Languages, Image as ImageIcon } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useTranslation } from 'react-i18next';
import { PageWrapper } from '../components/PageWrapper';
import { ContentItem, ArticleSubmission, User as UserType } from '../types';
import { apiFetch, setAuthToken, avatarText } from '../lib/api';
import { articleImage, imgFallback } from '../images';

const parseDate = (dateInput: any) => {
  if (!dateInput) return new Date();
  
  if (typeof dateInput === 'object') {
    if (typeof dateInput.toDate === 'function') {
      return dateInput.toDate();
    }
    if (typeof dateInput.seconds === 'number') {
      return new Date(dateInput.seconds * 1000);
    }
  }
  
  if (dateInput instanceof Date) {
    return dateInput;
  }
  
  if (typeof dateInput === 'number') {
    return new Date(dateInput);
  }

  const dateString = String(dateInput);
  if (dateString.includes('T')) return new Date(dateString);
  return new Date(dateString.replace(' ', 'T') + 'Z');
};

interface AdminUser {
  id: string;
  email: string;
  name: string;
  username?: string;
  phone?: string;
  contact_email?: string;
  auth_provider?: string;
  firstName?: string;
  lastName?: string;
  picture: string;
  last_login: string;
  created_at: string;
}

// How the account was created, for the "Type" column
const accountType = (u: AdminUser): { label: string; className: string } => {
  if (u.auth_provider === 'phone') return { label: 'Telefon', className: 'bg-amber-50 text-amber-800' };
  if (u.auth_provider === 'apple_form') return { label: 'Apple', className: 'bg-black text-white' };
  if (u.auth_provider === 'google.com') return { label: 'Google', className: 'bg-blue-50 text-blue-700' };
  if (u.username) return { label: 'Sayt orqali', className: 'bg-blue-100 text-blue-800' };
  return { label: 'Google/Apple', className: 'bg-gray-100 text-gray-800' };
};
const accountLogin = (u: AdminUser) => u.phone || u.username || u.email || u.contact_email || '-';

interface AdminActivity {
  id: number;
  user_id: string;
  event_type: string;
  content_id: string;
  details: string;
  timestamp: string;
  email?: string;
  name?: string;
  content_title?: string;
}

export const Admin: React.FC<{ user: UserType | null }> = ({ user }) => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  // Admin rights are decided by the server (an admin session is only issued
  // for the correct ADMIN_PASSWORD). The page only mirrors that decision;
  // every /api/admin call is checked again on the server.
  const isAuthenticated = user?.role === 'admin';
  const [adminSigningIn, setAdminSigningIn] = useState(false);
  const [adminLoginError, setAdminLoginError] = useState<string | null>(null);
  const [adminPassword, setAdminPassword] = useState('');

  // The admin password is checked on the server (ADMIN_PASSWORD env variable).
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPassword) return;
    setAdminSigningIn(true);
    setAdminLoginError(null);
    try {
      const res = await apiFetch('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: adminPassword }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAdminLoginError(data.error || 'Sign-in failed.');
        return;
      }
      setAdminPassword('');
      if (data.token) setAuthToken(data.token);
      // App reloads the current user when it receives this message
      window.postMessage({ type: 'OAUTH_AUTH_SUCCESS' }, window.location.origin);
    } catch {
      setAdminLoginError('Network error. Please try again.');
    } finally {
      setAdminSigningIn(false);
    }
  };

  const [activeTab, setActiveTab] = useState<'users' | 'activity' | 'departed' | 'content' | 'newsletter' | 'messages' | 'submissions'>('users');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [activity, setActivity] = useState<AdminActivity[]>([]);
  const [contentList, setContentList] = useState<ContentItem[]>([]);
  const [subscribers, setSubscribers] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [submissions, setSubmissions] = useState<ArticleSubmission[]>([]);
  const [loading, setLoading] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleteSubmissionConfirmId, setDeleteSubmissionConfirmId] = useState<string | null>(null);
  const [selectedSubmission, setSelectedSubmission] = useState<ArticleSubmission | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [submissionFilter, setSubmissionFilter] = useState<'pending' | 'accepted' | 'rejected'>('pending');

  // New Content Form State
  const [contentForm, setContentForm] = useState({
    type: 'article',
    category: 'uzbekistan',
    title_uz: '',
    title_ru: '',
    title_en: '',
    excerpt_uz: '',
    excerpt_ru: '',
    excerpt_en: '',
    body_uz: '',
    body_ru: '',
    body_en: '',
    author: '',
    image_url: '',
    video_url: ''
  });


  // Phones show each table row as a card; every cell needs its column name
  // (see .admin-table in index.css). Runs after each render, tables are small.
  useLayoutEffect(() => {
    document.querySelectorAll<HTMLTableElement>('table.admin-table').forEach(table => {
      const labels = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent?.trim() || '');
      table.querySelectorAll('tbody tr').forEach(tr => {
        Array.from(tr.children).forEach((td, i) => {
          if (labels[i] !== undefined && td.getAttribute('data-label') !== labels[i]) td.setAttribute('data-label', labels[i]);
        });
      });
    });
  });

  // Server error text, so the admin sees why something failed
  const errorText = async (res: Response, fallback: string) => {
    const data = await res.json().catch(() => ({} as any));
    return data?.error || `${fallback} (${res.status})`;
  };

  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [syncError, setSyncError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const fetchingRef = useRef(false);

  const fetchData = async () => {
    if (fetchingRef.current) return; // one refresh at a time
    fetchingRef.current = true;
    setRefreshing(true);
    let sessionLost = false;
    const load = async (url: string) => {
      const res = await apiFetch(url);
      if (res.status === 401 || res.status === 403) sessionLost = true;
      if (!res.ok) throw new Error(`${url} -> ${res.status}`);
      return res.json();
    };
    try {
      const results = await Promise.allSettled([
        load('/api/admin/users'),
        load('/api/admin/activity'),
        load('/api/admin/content'),
        load('/api/admin/newsletter'),
        load('/api/admin/messages'),
        load('/api/admin/submissions'),
      ]);
      if (sessionLost) {
        // The 12-hour admin session ended (or the password changed):
        // reload the user so the login form comes back.
        window.postMessage({ type: 'OAUTH_AUTH_SUCCESS' }, window.location.origin);
        return;
      }
      const [u, a, c, n, m, sub] = results;
      if (u.status === 'fulfilled' && Array.isArray(u.value)) setUsers(u.value);
      if (a.status === 'fulfilled' && Array.isArray(a.value)) setActivity(a.value);
      if (c.status === 'fulfilled' && Array.isArray(c.value)) setContentList(c.value);
      if (n.status === 'fulfilled' && Array.isArray(n.value)) setSubscribers(n.value);
      if (m.status === 'fulfilled' && Array.isArray(m.value)) setMessages(m.value);
      if (sub.status === 'fulfilled' && Array.isArray(sub.value)) setSubmissions(sub.value);
      const failed = results.filter(r => r.status === 'rejected');
      failed.forEach(r => console.error('Admin data load failed:', (r as PromiseRejectedResult).reason));
      setSyncError(failed.length > 0);
      if (failed.length < results.length) setLastUpdated(new Date());
    } finally {
      fetchingRef.current = false;
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    setLoading(true);
    fetchData().finally(() => setLoading(false));
    // Near real time: refresh every 10 s while the tab is visible, and at once
    // when the admin comes back to the tab or the phone wakes up.
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') fetchData();
    };
    const timer = setInterval(refreshIfVisible, 10000);
    document.addEventListener('visibilitychange', refreshIfVisible);
    window.addEventListener('focus', refreshIfVisible);
    window.addEventListener('online', refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
      window.removeEventListener('focus', refreshIfVisible);
      window.removeEventListener('online', refreshIfVisible);
    };
  }, [isAuthenticated]);

  // Ends the admin session (a 12-hour token) instead of leaving it open
  const handleLogout = async () => {
    try {
      await apiFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore: the token is cleared locally anyway
    }
    setAuthToken(null);
    window.postMessage({ type: 'OAUTH_AUTH_SUCCESS' }, window.location.origin);
    navigate('/');
  };

  const handleSendMessage = async () => {
    if (!selectedUser || !messageText) return;
    
    try {
      const res = await apiFetch('/api/admin/message', {
        method: 'POST',
        body: JSON.stringify({ userId: selectedUser.id, message: messageText, userName: selectedUser.name })
      });
      
      if (res.ok) {
        alert(t('admin.msg_success'));
        setMessageText('');
        setSelectedUser(null);
        fetchData();
      } else {
        alert(`${t('admin.msg_failed')}\n${await errorText(res, 'Error')}`);
      }
    } catch (err) {
      alert(t('admin.msg_error'));
    }
  };

  const handleAddContent = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch('/api/admin/content', {
        method: 'POST',
        body: JSON.stringify(contentForm)
      });
      
      if (res.ok) {
        alert('New content successfully added and notifications sent to users!');
        fetchData();
        setContentForm({
          type: 'article',
          category: 'uzbekistan',
          title_uz: '',
          title_ru: '',
          title_en: '',
          excerpt_uz: '',
          excerpt_ru: '',
          excerpt_en: '',
          body_uz: '',
          body_ru: '',
          body_en: '',
          author: '',
          image_url: '',
          video_url: ''
        });
      } else {
        alert(await errorText(res, 'Could not add the content'));
      }
    } catch (err) {
      console.error(err);
      alert('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteContent = async (id: string) => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/admin/content/${id}`, {
        method: 'DELETE'
      });
      
      if (res.ok) {
        fetchData();
        setDeleteConfirmId(null);
      } else {
        alert(await errorText(res, 'Could not delete the content'));
      }
    } catch (err) {
      console.error(err);
      alert('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateSubmission = async (id: string, status: 'accepted' | 'rejected') => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/admin/submissions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, admin_feedback: feedbackText })
      });
      
      if (res.ok) {
        alert(status === 'accepted' ? 'Article approved and published to site!' : 'Article rejected.');
        setSelectedSubmission(null);
        setFeedbackText('');
        fetchData();
      } else {
        alert(await errorText(res, 'Could not update the submission'));
      }
    } catch (err) {
      console.error(err);
      alert('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteSubmission = async (id: string) => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/admin/submissions/${id}`, {
        method: 'DELETE'
      });
      
      if (res.ok) {
        setDeleteSubmissionConfirmId(null);
        setSelectedSubmission(null);
        fetchData();
      } else {
        alert(await errorText(res, 'Could not delete the submission'));
      }
    } catch (err) {
      console.error(err);
      alert('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const exportPDF = () => {
    const doc = new jsPDF();
    
    // Header
    doc.setFontSize(20);
    doc.setTextColor(10, 25, 47); // Navy
    doc.text('Tahqiq Admin Report', 14, 22);
    
    doc.setFontSize(11);
    doc.setTextColor(100);
    doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 30);

    // Users Table
    doc.setFontSize(14);
    doc.setTextColor(0);
    doc.text('Registered Users', 14, 45);
    
    autoTable(doc, {
      startY: 50,
      head: [['Name', 'Email', 'Last Login', 'Joined']],
      body: users.map(u => [
        u.name || 'N/A',
        u.email || 'N/A',
        u.last_login ? parseDate(u.last_login).toLocaleDateString() : 'Never',
        u.created_at ? parseDate(u.created_at).toLocaleDateString() : 'Unknown'
      ]),
      theme: 'grid',
      headStyles: { fillColor: [10, 25, 47] }
    });

    // Activity Table
    const finalY = (doc as any).lastAutoTable.finalY || 50;
    doc.text('Recent Activity', 14, finalY + 15);

    autoTable(doc, {
      startY: finalY + 20,
      head: [['User', 'Action', 'Details', 'Time']],
      body: activity.map(a => [
        a.email || 'Unknown',
        a.event_type,
        a.content_title || a.details || '-',
        a.timestamp ? parseDate(a.timestamp).toLocaleString() : 'Unknown'
      ]),
      theme: 'striped',
      headStyles: { fillColor: [197, 160, 89] } // Gold
    });

    doc.save('tahqiq-admin-report.pdf');
  };

  if (!isAuthenticated) {
    return (
      <PageWrapper className="min-h-screen bg-navy flex items-center justify-center p-4">
        <motion.div 
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="bg-white p-8 rounded-lg shadow-2xl w-full max-w-md text-center"
        >
          <div className="flex justify-center mb-6">
            <div className="w-16 h-16 bg-navy rounded-full flex items-center justify-center">
              <Lock className="text-gold" size={32} />
            </div>
          </div>
          <h2 className="text-2xl font-serif font-bold text-navy mb-2">{t('admin.access')}</h2>
          <p className="text-gray-500 mb-6 text-sm">
            {user ? 'You are signed in as a reader. Enter the admin password to open the admin panel.' : 'Enter the admin password to open the admin panel.'}
          </p>
          <form onSubmit={handleAdminLogin} className="text-left">
            <label htmlFor="admin-password" className="block text-[10px] font-bold uppercase tracking-[0.2em] text-gray-500 mb-2">Admin password</label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              value={adminPassword}
              onChange={e => setAdminPassword(e.target.value)}
              disabled={adminSigningIn}
              autoFocus
              className="w-full px-4 py-3 mb-4 border-2 border-gray-100 bg-gray-50 rounded outline-none focus:border-gold text-navy"
            />
            {adminLoginError && (
              <p role="alert" className="mb-4 p-3 rounded bg-red-50 border border-red-200 text-red-600 text-xs text-center">{adminLoginError}</p>
            )}
            <button
              type="submit"
              disabled={adminSigningIn || !adminPassword}
              className="w-full bg-navy text-white py-4 mb-3 font-bold uppercase tracking-widest hover:bg-gold transition-colors duration-300 disabled:opacity-60"
            >
              {adminSigningIn ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <button
            onClick={() => navigate('/')}
            className="w-full border-2 border-navy/10 text-navy py-4 font-bold uppercase tracking-widest hover:border-gold transition-colors duration-300"
          >
            Back to home
          </button>
        </motion.div>
      </PageWrapper>
    );
  }

  return (
    <PageWrapper className="min-h-screen bg-paper dark:bg-dark-bg transition-colors duration-500">
      {/* Admin Header */}
      <header className="bg-navy text-white shadow-lg sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-2 sm:space-x-4">
            <div className="w-8 h-8 bg-gold rounded flex items-center justify-center flex-shrink-0">
              <span className="font-serif font-bold text-navy">T</span>
            </div>
            <span className="font-bold tracking-widest uppercase text-[10px] sm:text-sm truncate">{t('admin.console')}</span>
          </div>
          <div className="flex items-center space-x-3 sm:space-x-6">
            <button
              onClick={() => fetchData()}
              title={lastUpdated ? `Last updated: ${lastUpdated.toLocaleTimeString()}` : 'Refresh'}
              aria-label="Refresh data"
              data-testid="admin-live"
              className="flex items-center space-x-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider hover:text-gold transition-colors"
            >
              <span className={`w-2 h-2 rounded-full ${syncError ? 'bg-red-400' : 'bg-green-400 animate-pulse'}`}></span>
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
              <span className="hidden md:inline">{syncError ? 'Offline' : 'Live'}{lastUpdated ? ` · ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}</span>
            </button>
            <div className="h-4 w-[1px] bg-white/20"></div>
            <button onClick={exportPDF} className="flex items-center space-x-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider hover:text-gold transition-colors">
              <Download size={14} className="sm:w-4 sm:h-4" />
              <span className="hidden sm:inline">{t('admin.export')}</span>
            </button>
            <div className="h-4 w-[1px] bg-white/20"></div>
            <button onClick={handleLogout} className="flex items-center space-x-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider hover:text-red-400 transition-colors">
              <LogOut size={14} className="sm:w-4 sm:h-4" />
              <span className="hidden sm:inline">{t('admin.exit')}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {/* Stats Overview */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 mb-8">
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-white dark:bg-dark-card p-5 sm:p-6 rounded-sm shadow-sm border-l-4 border-gold"
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{t('admin.total_users')}</p>
                <h3 className="text-2xl sm:text-3xl font-serif font-bold text-navy dark:text-white mt-2">{users.length}</h3>
              </div>
              <Users className="text-gold/50" size={24} />
            </div>
          </motion.div>
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="bg-white dark:bg-dark-card p-5 sm:p-6 rounded-sm shadow-sm border-l-4 border-navy"
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{t('admin.active_today')}</p>
                <h3 className="text-2xl sm:text-3xl font-serif font-bold text-navy dark:text-white mt-2">
                  {users.filter(u => u.last_login && parseDate(u.last_login).toDateString() === new Date().toDateString()).length}
                </h3>
              </div>
              <Activity className="text-navy/50 dark:text-white/50" size={24} />
            </div>
          </motion.div>
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="bg-white dark:bg-dark-card p-5 sm:p-6 rounded-sm shadow-sm border-l-4 border-green-500 sm:col-span-2 lg:col-span-1"
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{t('admin.total_actions')}</p>
                <h3 className="text-2xl sm:text-3xl font-serif font-bold text-navy dark:text-white mt-2">{activity.length}</h3>
              </div>
              <FileText className="text-green-500/50" size={24} />
            </div>
          </motion.div>
        </div>

        {/* Tabs */}
        <div className="flex gap-6 sm:gap-8 border-b border-navy/10 dark:border-gold/10 mb-8 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
          <button
            onClick={() => setActiveTab('users')}
            className={`pb-4 text-xs font-bold uppercase tracking-widest transition-colors whitespace-nowrap flex-shrink-0 ${
              activeTab === 'users' 
                ? 'text-navy dark:text-gold border-b-2 border-navy dark:border-gold' 
                : 'text-gray-400 hover:text-navy dark:hover:text-gold'
            }`}
          >
            {t('admin.user_mgmt')}
          </button>
          <button
            onClick={() => setActiveTab('activity')}
            className={`pb-4 text-xs font-bold uppercase tracking-widest transition-colors whitespace-nowrap flex-shrink-0 ${
              activeTab === 'activity' 
                ? 'text-navy dark:text-gold border-b-2 border-navy dark:border-gold' 
                : 'text-gray-400 hover:text-navy dark:hover:text-gold'
            }`}
          >
            {t('admin.activity_logs')}
          </button>
          <button
            onClick={() => setActiveTab('departed')}
            className={`pb-4 text-xs font-bold uppercase tracking-widest transition-colors whitespace-nowrap flex-shrink-0 ${
              activeTab === 'departed' 
                ? 'text-navy dark:text-gold border-b-2 border-navy dark:border-gold' 
                : 'text-gray-400 hover:text-navy dark:hover:text-gold'
            }`}
          >
            {t('admin.departed_users')}
          </button>
          <button
            onClick={() => setActiveTab('content')}
            className={`pb-4 text-xs font-bold uppercase tracking-widest transition-colors whitespace-nowrap flex-shrink-0 ${
              activeTab === 'content' 
                ? 'text-navy dark:text-gold border-b-2 border-navy dark:border-gold' 
                : 'text-gray-400 hover:text-navy dark:hover:text-gold'
            }`}
          >
            {t('admin.content_mgmt')}
          </button>
          <button
            onClick={() => setActiveTab('newsletter')}
            className={`pb-4 text-xs font-bold uppercase tracking-widest transition-colors whitespace-nowrap flex-shrink-0 ${
              activeTab === 'newsletter' 
                ? 'text-navy dark:text-gold border-b-2 border-navy dark:border-gold' 
                : 'text-gray-400 hover:text-navy dark:hover:text-gold'
            }`}
          >
            {t('admin.subscribers')}
          </button>
          <button
            onClick={() => setActiveTab('messages')}
            className={`pb-4 text-xs font-bold uppercase tracking-widest transition-colors whitespace-nowrap flex-shrink-0 ${
              activeTab === 'messages' 
                ? 'text-navy dark:text-gold border-b-2 border-navy dark:border-gold' 
                : 'text-gray-400 hover:text-navy dark:hover:text-gold'
            }`}
          >
            {t('admin.messages')}
          </button>
          <button
            onClick={() => setActiveTab('submissions')}
            className={`pb-4 text-xs font-bold uppercase tracking-widest transition-colors whitespace-nowrap flex-shrink-0 ${
              activeTab === 'submissions' 
                ? 'text-navy dark:text-gold border-b-2 border-navy dark:border-gold' 
                : 'text-gray-400 hover:text-navy dark:hover:text-gold'
            }`}
          >
            {t('admin.user_submissions')}
          </button>
        </div>

        {/* Content */}
        {activeTab === 'users' && (
          <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full admin-table">
                <thead className="bg-navy/5 dark:bg-gold/5">
                  <tr>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.user')}</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Login / Email</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Telefon</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Turi</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.last_active')}</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                  {users.map((user) => (
                    <tr key={user.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center space-x-3">
                          <div className="w-8 h-8 rounded-full bg-navy/10 dark:bg-gold/10 flex items-center justify-center text-navy dark:text-gold font-bold">
                            {avatarText(user.name)}
                          </div>
                          <span className="font-medium text-sm text-navy dark:text-white">{user.name}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">{accountLogin(user)}</td>
                      <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400 whitespace-nowrap">{user.phone || '-'}</td>
                      <td className="px-6 py-4">
                        <span className={`inline-block px-2 py-1 rounded text-[10px] font-bold uppercase tracking-wider ${accountType(user).className}`}>
                          {accountType(user).label}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">
                        {user.last_login ? parseDate(user.last_login).toLocaleString() : 'Never'}
                      </td>
                      <td className="px-6 py-4">
                        <button 
                          onClick={() => setSelectedUser(user)}
                          className="text-navy dark:text-gold hover:underline text-xs font-bold uppercase tracking-wider"
                        >
                          {t('admin.message')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        
        {activeTab === 'activity' && (
          <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm overflow-hidden">
             <div className="overflow-x-auto">
              <table className="w-full admin-table">
                <thead className="bg-navy/5 dark:bg-gold/5">
                  <tr>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.time')}</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.user')}</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.event')}</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.details')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                  {activity.map((log) => (
                    <tr key={log.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                      <td className="px-6 py-4 text-sm text-gray-500 font-mono">
                        {log.timestamp ? parseDate(log.timestamp).toLocaleString() : 'Unknown'}
                      </td>
                      <td className="px-6 py-4 text-sm text-navy dark:text-white font-medium">
                        {log.email || 'Unknown'}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-block px-2 py-1 rounded text-[10px] font-bold uppercase tracking-wider ${
                          log.event_type === 'login' ? 'bg-green-100 text-green-800' :
                          log.event_type === 'view' ? 'bg-blue-100 text-blue-800' :
                          log.event_type === 'logout' ? 'bg-red-100 text-red-800' :
                          log.event_type === 'share' ? 'bg-purple-100 text-purple-800' :
                          log.event_type === 'save' ? 'bg-yellow-100 text-yellow-800' :
                          log.event_type === 'register' ? 'bg-emerald-100 text-emerald-800' :
                          'bg-gray-100 text-gray-800'
                        }`}>
                          {log.event_type}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">
                        {log.content_title ? `${log.details}: ${log.content_title}` : log.details || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'departed' && (
          <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm overflow-hidden">
            <div className="p-5 sm:p-8 border-b border-navy/5 dark:border-gold/5">
              <h3 className="text-xl font-serif font-bold text-navy dark:text-white">{t('admin.inactive_users')}</h3>
              <p className="text-sm text-gray-500 mt-2">{t('admin.inactive_desc')}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full admin-table">
                <thead className="bg-navy/5 dark:bg-gold/5">
                  <tr>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.user')}</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Login / Email</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Telefon</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Oxirgi faollik</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Inaktivlik davri</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                  {users.filter(u => {
                    if (!u.last_login) return true;
                    const lastLogin = parseDate(u.last_login);
                    const diff = Date.now() - lastLogin.getTime();
                    return diff > 30 * 24 * 60 * 60 * 1000;
                  }).map((user) => (
                    <tr key={user.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center space-x-3">
                          <div className="w-8 h-8 rounded-full bg-navy/10 dark:bg-gold/10 flex items-center justify-center text-navy dark:text-gold font-bold">
                            {avatarText(user.name)}
                          </div>
                          <span className="font-medium text-sm text-navy dark:text-white">{user.name}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">{accountLogin(user)}</td>
                      <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">{user.phone || '-'}</td>
                      <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">
                        {user.last_login ? parseDate(user.last_login).toLocaleDateString() : 'Hech qachon'}
                      </td>
                      <td className="px-6 py-4">
                        <span className="text-xs font-bold text-red-500 uppercase tracking-wider">
                          {user.last_login 
                            ? `${Math.floor((Date.now() - parseDate(user.last_login).getTime()) / (1000 * 60 * 60 * 24))} kun`
                            : 'Noma\'lum'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'newsletter' && (
          <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm overflow-hidden">
            <div className="p-5 sm:p-8 border-b border-navy/5 dark:border-gold/5 flex flex-wrap gap-4 justify-between items-center">
              <div>
                <h3 className="text-xl font-serif font-bold text-navy dark:text-white">{t('admin.newsletter_subs')}</h3>
                <p className="text-sm text-gray-500 mt-2">{t('admin.newsletter_desc')}</p>
              </div>
              <div className="bg-gold/10 text-gold px-4 py-2 rounded-full text-xs font-bold uppercase tracking-widest">
                {subscribers.length} Obunachi
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full admin-table">
                <thead className="bg-navy/5 dark:bg-gold/5">
                  <tr>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Email</th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Obuna sanasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                  {subscribers.map((sub) => (
                    <tr key={sub.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                      <td className="px-6 py-4 text-sm text-navy dark:text-white font-medium">{sub.email}</td>
                      <td className="px-6 py-4 text-sm text-gray-500">
                        {sub.subscribed_at ? parseDate(sub.subscribed_at).toLocaleString() : 'N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'messages' && (
          <div className="space-y-8">
            <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm overflow-hidden">
              <div className="p-5 sm:p-8 border-b border-navy/5 dark:border-gold/5">
                <h3 className="text-xl font-serif font-bold text-navy dark:text-white">{t('admin.send_to_users')}</h3>
                <p className="text-sm text-gray-500 mt-2">{t('admin.send_to_users_desc')}</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full admin-table">
                  <thead className="bg-navy/5 dark:bg-gold/5">
                    <tr>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">{t('admin.user')}</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Login / Email</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Telefon</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Amallar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                    {users.map((user) => (
                      <tr key={user.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center space-x-3">
                            <div className="w-8 h-8 rounded-full bg-navy/10 dark:bg-gold/10 flex items-center justify-center text-navy dark:text-gold font-bold">
                              {avatarText(user.name)}
                            </div>
                            <span className="font-medium text-sm text-navy dark:text-white">{user.name}</span>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">{accountLogin(user)}</td>
                        <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">{user.phone || '-'}</td>
                        <td className="px-6 py-4">
                          <button 
                            onClick={() => setSelectedUser(user)}
                            className="flex items-center space-x-2 px-4 py-2 bg-navy text-white rounded text-[10px] font-bold uppercase tracking-widest hover:bg-gold transition-colors"
                          >
                            <Send size={14} />
                            <span>Xabar yuborish</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm overflow-hidden">
              <div className="p-5 sm:p-8 border-b border-navy/5 dark:border-gold/5">
                <h3 className="text-xl font-serif font-bold text-navy dark:text-white">{t('admin.msg_history')}</h3>
                <p className="text-sm text-gray-500 mt-2">{t('admin.msg_history_desc')}</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full admin-table">
                  <thead className="bg-navy/5 dark:bg-gold/5">
                    <tr>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Kimga</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Xabar</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Sana</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                    {[...messages].sort((a, b) => parseDate(b.sent_at).getTime() - parseDate(a.sent_at).getTime()).map((msg) => (
                      <tr key={msg.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                        <td className="px-6 py-4 text-sm text-navy dark:text-white font-medium">{msg.to_name}</td>
                        <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400 max-w-md truncate">{msg.message}</td>
                        <td className="px-6 py-4 text-sm text-gray-500">
                          {msg.sent_at ? parseDate(msg.sent_at).toLocaleString() : 'N/A'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'submissions' && (
          <div className="space-y-8">
            <div className="flex flex-wrap gap-2 sm:gap-4">
              {(['pending', 'accepted', 'rejected'] as const).map((status) => (
                <button
                  key={status}
                  onClick={() => setSubmissionFilter(status)}
                  className={`px-4 sm:px-6 py-2 rounded-full text-[10px] font-bold uppercase tracking-widest transition-all ${
                    submissionFilter === status
                      ? 'bg-gold text-white shadow-lg shadow-gold/20'
                      : 'bg-white dark:bg-dark-card text-gray-500 hover:text-navy dark:hover:text-gold border border-navy/5 dark:border-gold/10'
                  }`}
                >
                  {status === 'pending' ? t('admin.pending') : status === 'accepted' ? t('admin.accepted') : t('admin.rejected')}
                  <span className="ml-2 opacity-60">({submissions.filter(s => s.status === status).length})</span>
                </button>
              ))}
            </div>

            <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full admin-table">
                  <thead className="bg-navy/5 dark:bg-gold/5">
                    <tr>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Rasm</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Muallif</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Sarlavha</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Kategoriya</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Sana</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Amallar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                    {submissions
                      .filter(s => s.status === submissionFilter)
                      .sort((a, b) => parseDate(b.created_at).getTime() - parseDate(a.created_at).getTime())
                      .map((sub) => (
                        <tr key={sub.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                          <td className="px-6 py-4">
                            <div className="w-12 h-8 rounded bg-gray-100 dark:bg-white/5 overflow-hidden">
                              {sub.image_url ? (
                                <img 
                                  src={sub.image_url} 
                                  alt="" 
                                  className="w-full h-full object-cover"
                                  referrerPolicy="no-referrer"
                                  onError={imgFallback(400)}
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-gray-400">
                                  <ImageIcon size={14} />
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center space-x-3">
                              <div className="w-8 h-8 rounded-full bg-gold/10 flex items-center justify-center text-gold font-bold">
                                {avatarText(sub.userName)}
                              </div>
                              <span className="font-medium text-sm text-navy dark:text-white">{sub.userName}</span>
                            </div>
                          </td>
                          <td className="px-6 py-4 text-sm text-navy dark:text-white font-medium max-w-xs truncate">{sub.title_uz}</td>
                          <td className="px-6 py-4 text-xs uppercase tracking-wider text-gray-500">{sub.category}</td>
                          <td className="px-6 py-4 text-sm text-gray-500">{new Date(sub.created_at).toLocaleDateString()}</td>
                          <td className="px-6 py-4">
                            <button 
                              onClick={() => setSelectedSubmission(sub)}
                              className="flex items-center space-x-2 px-4 py-2 bg-navy text-white rounded text-[10px] font-bold uppercase tracking-widest hover:bg-gold transition-colors"
                            >
                              <Eye size={14} />
                              <span>Ko'rib chiqish</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    {submissions.filter(s => s.status === submissionFilter).length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-6 py-12 text-center text-gray-400 italic">{t('admin.no_data')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'content' && (
          <div className="bg-white dark:bg-dark-card rounded-sm shadow-sm p-5 sm:p-8">
            <div className="flex justify-between items-center mb-8">
              <h3 className="text-xl font-serif font-bold text-navy dark:text-white">{t('admin.add_content')}</h3>
            </div>
            <form onSubmit={handleAddContent} className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-4">
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Type</label>
                  <select 
                    value={contentForm.type}
                    onChange={(e) => setContentForm({...contentForm, type: e.target.value})}
                    className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all"
                  >
                    <option value="article">Article</option>
                    <option value="video">Video</option>
                  </select>
                </div>
                <div className="space-y-4">
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Section</label>
                  <select 
                    value={contentForm.category}
                    onChange={(e) => setContentForm({...contentForm, category: e.target.value})}
                    className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all"
                  >
                    <option value="uzbekistan">Uzbekistan Politics</option>
                    <option value="global">Global Politics</option>
                    <option value="opinion">Opinion & Analysis</option>
                    <option value="historical">Historical Context</option>
                  </select>
                </div>
              </div>

              <div className="space-y-6">
                <div className="grid grid-cols-1 gap-6">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Sarlavha (English)</label>
                    <input 
                      required
                      type="text"
                      placeholder="Enter title in English..."
                      value={contentForm.title_en}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContentForm({
                          ...contentForm,
                          title_en: val,
                          title_uz: val,
                          title_ru: val
                        });
                      }}
                      className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-6">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Qisqacha (English)</label>
                    <textarea 
                      required
                      placeholder="Enter brief excerpt in English..."
                      value={contentForm.excerpt_en}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContentForm({
                          ...contentForm,
                          excerpt_en: val,
                          excerpt_uz: val,
                          excerpt_ru: val
                        });
                      }}
                      className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all h-24 resize-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-6">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Matn (English)</label>
                    <textarea 
                      placeholder="Enter article body in English..."
                      value={contentForm.body_en}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContentForm({
                          ...contentForm,
                          body_en: val,
                          body_uz: val,
                          body_ru: val
                        });
                      }}
                      className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all h-48 resize-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Muallif</label>
                    <input 
                      required
                      type="text"
                      value={contentForm.author}
                      onChange={(e) => setContentForm({...contentForm, author: e.target.value})}
                      className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Image URL (ixtiyoriy)</label>
                    <input 
                      type="text"
                      value={contentForm.image_url}
                      onChange={(e) => setContentForm({...contentForm, image_url: e.target.value})}
                      className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Video URL (ixtiyoriy)</label>
                    <input 
                      type="text"
                      value={contentForm.video_url}
                      onChange={(e) => setContentForm({...contentForm, video_url: e.target.value})}
                      className="w-full p-4 bg-gray-50 dark:bg-white/5 border border-transparent focus:border-gold outline-none rounded transition-all"
                    />
                  </div>
                </div>
              </div>

              <button 
                type="submit"
                disabled={loading}
                className="w-full py-5 bg-navy text-white font-bold uppercase tracking-widest rounded shadow-xl hover:bg-gold transition-all disabled:opacity-50"
              >
                {loading ? t('admin.loading') : t('admin.publish_and_notify')}
              </button>
            </form>

            <div className="mt-16">
              <h3 className="text-xl font-serif font-bold text-navy dark:text-white mb-8">{t('admin.existing_content')}</h3>
              <div className="overflow-x-auto">
                <table className="w-full admin-table">
                  <thead className="bg-navy/5 dark:bg-gold/5">
                    <tr>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Rasm</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Sarlavha</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Turi</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Bo'lim</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Sana</th>
                      <th className="px-6 py-4 text-left text-[10px] font-bold uppercase tracking-widest text-navy dark:text-gold">Harakatlar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy/5 dark:divide-gold/5">
                    {contentList.filter(i => i.is_admin_added).map((item) => (
                      <tr key={item.id} className="hover:bg-navy/5 dark:hover:bg-gold/5 transition-colors">
                        <td className="px-6 py-4">
                          <div className="w-12 h-8 rounded bg-gray-100 dark:bg-white/5 overflow-hidden">
                            {item.image_url ? (
                              <img 
                                src={articleImage(item, 400)} 
                                alt="" 
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                                onError={imgFallback(400)}
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-gray-400">
                                <ImageIcon size={14} />
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <span className="font-medium text-sm text-navy dark:text-white">{item.title_uz}</span>
                        </td>
                        <td className="px-6 py-4">
                          <span className="text-xs uppercase tracking-wider text-gray-500">{item.type}</span>
                        </td>
                        <td className="px-6 py-4">
                          <span className="text-xs uppercase tracking-wider text-gray-500">{item.category}</span>
                        </td>
                        <td className="px-6 py-4 text-sm text-gray-500">
                          {item.created_at ? new Date(item.created_at).toLocaleDateString() : 'N/A'}
                        </td>
                        <td className="px-6 py-4">
                          <button 
                            onClick={() => setDeleteConfirmId(item.id)}
                            className="text-red-500 hover:text-red-700 transition-colors p-2 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg"
                            title="O'chirish"
                          >
                            <Trash2 size={18} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Submission Review Modal */}
      {selectedSubmission && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center z-[120] p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-dark-card w-full max-w-4xl max-h-[90vh] rounded-3xl shadow-2xl overflow-hidden flex flex-col border border-navy/5 dark:border-gold/10"
          >
            <div className="bg-navy p-6 flex justify-between items-center">
              <div className="flex items-center space-x-4">
                <div className="w-10 h-10 bg-gold rounded-full flex items-center justify-center text-navy font-bold">
                  {avatarText(selectedSubmission.userName)}
                </div>
                <div>
                  <h3 className="text-white font-bold uppercase tracking-widest text-sm">{selectedSubmission.userName}'s article</h3>
                  <p className="text-white/50 text-[10px] uppercase tracking-widest">{new Date(selectedSubmission.created_at).toLocaleString()}</p>
                </div>
              </div>
              <button onClick={() => setSelectedSubmission(null)} className="text-white/50 hover:text-white">
                <X size={24} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-8 space-y-8">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                <div className="space-y-4">
                  <h4 className="text-xs font-bold uppercase tracking-widest text-gold">O'zbekcha</h4>
                  <h5 className="text-lg sm:text-xl font-serif font-bold text-navy dark:text-white">{selectedSubmission.title_uz}</h5>
                  <p className="text-sm text-gray-500 italic">{selectedSubmission.excerpt_uz}</p>
                  <div className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap leading-relaxed">{selectedSubmission.body_uz}</div>
                </div>
                <div className="space-y-4">
                  <h4 className="text-xs font-bold uppercase tracking-widest text-gold">Русский</h4>
                  <h5 className="text-lg sm:text-xl font-serif font-bold text-navy dark:text-white">{selectedSubmission.title_ru}</h5>
                  <p className="text-sm text-gray-500 italic">{selectedSubmission.excerpt_ru}</p>
                  <div className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap leading-relaxed">{selectedSubmission.body_ru}</div>
                </div>
                <div className="space-y-4">
                  <h4 className="text-xs font-bold uppercase tracking-widest text-gold">English</h4>
                  <h5 className="text-lg sm:text-xl font-serif font-bold text-navy dark:text-white">{selectedSubmission.title_en}</h5>
                  <p className="text-sm text-gray-500 italic">{selectedSubmission.excerpt_en}</p>
                  <div className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap leading-relaxed">{selectedSubmission.body_en}</div>
                </div>
              </div>

              <div className="bg-navy/5 dark:bg-white/5 p-6 rounded-2xl border border-navy/5 dark:border-gold/10 space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-widest text-navy/40 dark:text-gold/40">Media va Havolalar</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {selectedSubmission.image_url && (
                    <div className="space-y-4">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400 block mb-2">Rasm URL</span>
                        <a href={selectedSubmission.image_url} target="_blank" rel="noreferrer" className="text-sm text-gold hover:underline truncate block">{selectedSubmission.image_url}</a>
                      </div>
                      <div className="aspect-video rounded-xl overflow-hidden bg-gray-100 dark:bg-white/5 border border-navy/5 dark:border-gold/10">
                        <img 
                          src={selectedSubmission.image_url} 
                          alt="Preview" 
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                          onError={imgFallback(800)}
                        />
                      </div>
                    </div>
                  )}
                  {selectedSubmission.video_url && (
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400 block mb-2">Video URL</span>
                      <a href={selectedSubmission.video_url} target="_blank" rel="noreferrer" className="text-sm text-gold hover:underline truncate block">{selectedSubmission.video_url}</a>
                    </div>
                  )}
                </div>
              </div>

              {selectedSubmission.status === 'pending' && (
                <div className="space-y-4">
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Admin Feedback (optional, visible when rejected)</label>
                  <textarea
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    className="w-full h-24 p-4 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50 dark:bg-dark-bg focus:outline-none focus:border-gold transition-colors resize-none"
                    placeholder="Your feedback about this article..."
                  ></textarea>
                </div>
              )}
            </div>

            {selectedSubmission.status === 'pending' ? (
              <div className="p-4 sm:p-8 bg-gray-50 dark:bg-dark-bg border-t border-navy/5 dark:border-gold/10 flex flex-col-reverse sm:flex-row justify-end gap-3 sm:gap-4">
                <button 
                  onClick={() => handleUpdateSubmission(selectedSubmission.id, 'rejected')}
                  disabled={loading}
                  className="px-8 py-3 bg-red-500 text-white rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-red-600 transition-all flex items-center justify-center space-x-2 disabled:opacity-50"
                >
                  <XCircle size={16} />
                  <span>Reject</span>
                </button>
                <button 
                  onClick={() => handleUpdateSubmission(selectedSubmission.id, 'accepted')}
                  disabled={loading}
                  className="px-8 py-3 bg-emerald-500 text-white rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-emerald-600 transition-all flex items-center justify-center space-x-2 disabled:opacity-50"
                >
                  <CheckCircle size={16} />
                  <span>Approve & Publish</span>
                </button>
              </div>
            ) : selectedSubmission.status !== 'pending' ? (
              <div className="p-4 sm:p-8 bg-gray-50 dark:bg-dark-bg border-t border-navy/5 dark:border-gold/10 flex flex-col-reverse sm:flex-row justify-end gap-3 sm:gap-4">
                <button 
                  onClick={() => setDeleteSubmissionConfirmId(selectedSubmission.id)}
                  disabled={loading}
                  className="px-8 py-3 bg-red-500 text-white rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-red-600 transition-all flex items-center justify-center space-x-2 disabled:opacity-50"
                >
                  <Trash2 size={16} />
                  <span>Delete Article</span>
                </button>
              </div>
            ) : null}
          </motion.div>
        </div>
      )}

      {/* Message Modal */}
      {selectedUser && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white dark:bg-dark-card w-full max-w-lg rounded-lg shadow-2xl overflow-hidden"
          >
            <div className="bg-navy p-4 flex justify-between items-center">
              <h3 className="text-white font-bold uppercase tracking-widest text-sm">{t('admin.message_to')} {selectedUser.name}</h3>
              <button onClick={() => setSelectedUser(null)} className="text-white/50 hover:text-white">
                <X size={18} />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-gray-500">{t('admin.send_notification')}</p>
              <textarea
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className="w-full h-32 p-4 border border-gray-200 dark:border-gray-700 rounded bg-gray-50 dark:bg-dark-bg focus:outline-none focus:border-gold transition-colors resize-none"
                placeholder={t('admin.type_message')}
              ></textarea>
              <div className="flex justify-end space-x-4">
                <button 
                  onClick={() => setSelectedUser(null)}
                  className="px-4 py-2 text-xs font-bold uppercase tracking-widest text-gray-500 hover:text-navy"
                >
                  {t('admin.cancel')}
                </button>
                <button 
                  onClick={handleSendMessage}
                  className="bg-navy text-white px-6 py-2 rounded text-xs font-bold uppercase tracking-widest hover:bg-gold transition-colors flex items-center space-x-2"
                >
                  <Send size={14} />
                  <span>{t('admin.send')}</span>
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center z-[110] p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-dark-card w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border border-navy/5 dark:border-gold/10"
          >
            <div className="p-8 text-center">
              <div className="w-20 h-20 bg-red-50 dark:bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} className="text-red-500" />
              </div>
              <h3 className="text-2xl font-serif font-bold text-navy dark:text-white mb-4">{t('admin.delete_content')}</h3>
              <p className="text-gray-500 dark:text-gray-400 mb-8">{t('admin.delete_confirm')}</p>
              
              <div className="flex flex-col space-y-3">
                <button 
                  onClick={() => handleDeleteContent(deleteConfirmId)}
                  disabled={loading}
                  className="w-full py-4 bg-red-500 text-white font-bold uppercase tracking-widest rounded-2xl hover:bg-red-600 transition-all shadow-lg shadow-red-500/20 disabled:opacity-50"
                >
                  {loading ? t('admin.loading') : t('admin.yes_delete')}
                </button>
                <button 
                  onClick={() => setDeleteConfirmId(null)}
                  className="w-full py-4 bg-gray-100 dark:bg-white/5 text-navy dark:text-white font-bold uppercase tracking-widest rounded-2xl hover:bg-gray-200 dark:hover:bg-white/10 transition-all"
                >
                  {t('admin.no_cancel')}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Delete Submission Modal */}
      {deleteSubmissionConfirmId && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center z-[130] p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-dark-card w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border border-navy/5 dark:border-gold/10"
          >
            <div className="p-8 text-center">
              <div className="w-20 h-20 bg-red-50 dark:bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} className="text-red-500" />
              </div>
              <h3 className="text-2xl font-serif font-bold text-navy dark:text-white mb-4">Delete Article</h3>
              <p className="text-gray-500 dark:text-gray-400 mb-8">Are you sure you want to delete this article? This action is irreversible and the article will be completely removed from the site.</p>
              
              <div className="flex flex-col space-y-3">
                <button 
                  onClick={() => handleDeleteSubmission(deleteSubmissionConfirmId)}
                  disabled={loading}
                  className="w-full py-4 bg-red-500 text-white font-bold uppercase tracking-widest rounded-2xl hover:bg-red-600 transition-all shadow-lg shadow-red-500/20 disabled:opacity-50"
                >
                  {loading ? t('admin.loading') : t('admin.yes_delete')}
                </button>
                <button 
                  onClick={() => setDeleteSubmissionConfirmId(null)}
                  className="w-full py-4 bg-gray-100 dark:bg-white/5 text-navy dark:text-white font-bold uppercase tracking-widest rounded-2xl hover:bg-gray-200 dark:hover:bg-white/10 transition-all"
                >
                  {t('admin.no_cancel')}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </PageWrapper>
  );
};
