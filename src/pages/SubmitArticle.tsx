import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Send, Image as ImageIcon, Video, AlertCircle, CheckCircle, Loader2 } from 'lucide-react';
import { PageWrapper } from '../components/PageWrapper';
import { User } from '../types';
import { apiFetch } from '../lib/api';

interface SubmitArticleProps {
  user: User | null;
}

export const SubmitArticle: React.FC<SubmitArticleProps> = ({ user }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: '',
    excerpt: '',
    body: '',
    category: 'uzbekistan',
    image_url: '',
    video_url: ''
  });

  if (!user) {
    return (
      <PageWrapper className="py-24 text-center">
        <div className="max-w-md mx-auto bg-white dark:bg-dark-card p-12 rounded-2xl shadow-2xl border border-navy/10 dark:border-gold/10">
          <AlertCircle size={48} className="text-gold mx-auto mb-6" />
          <h2 className="text-2xl font-serif font-bold mb-4 text-navy dark:text-white">{t('submit_article.login_required')}</h2>
          <p className="text-gray-500 dark:text-gray-400 mb-8">{t('submit_article.login_required_desc')}</p>
          <button onClick={() => navigate('/')} className="btn-premium w-full">{t('submit_article.back_home')}</button>
        </div>
      </PageWrapper>
    );
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    // Map single input values to all language keys in the payload to ensure absolute compatibility with database schema and query fallbacks
    const payload = {
      title_uz: formData.title,
      title_ru: formData.title,
      title_en: formData.title,
      excerpt_uz: formData.excerpt,
      excerpt_ru: formData.excerpt,
      excerpt_en: formData.excerpt,
      body_uz: formData.body,
      body_ru: formData.body,
      body_en: formData.body,
      category: formData.category,
      image_url: formData.image_url,
      video_url: formData.video_url
    };

    try {
      const res = await apiFetch('/api/submissions', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        setSuccess(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setTimeout(() => navigate('/profile'), 3000);
      } else {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to submit article');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <PageWrapper className="py-24 text-center">
        <motion.div 
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-md mx-auto bg-white dark:bg-dark-card p-12 rounded-2xl shadow-2xl border border-gold/20"
        >
          <CheckCircle size={64} className="text-emerald-500 mx-auto mb-6" />
          <h2 className="text-3xl font-serif font-bold mb-4 text-navy dark:text-white">{t('submit_article.success_title')}</h2>
          <p className="text-gray-500 dark:text-gray-400 mb-8">
            {t('submit_article.success_desc')}
          </p>
          <div className="text-sm text-gold font-bold uppercase tracking-widest animate-pulse">
            {t('submit_article.redirecting')}
          </div>
        </motion.div>
      </PageWrapper>
    );
  }

  return (
    <PageWrapper className="py-8 sm:py-16 bg-gray-50 dark:bg-dark-bg transition-colors duration-500">
      <div className="news-container max-w-4xl px-4 sm:px-6">
        <motion.header 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8 sm:mb-12 text-center"
        >
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-serif font-bold text-navy dark:text-white mb-4 sm:mb-6">{t('submit_article.title')}</h1>
          <div className="bg-gold/10 border border-gold/20 p-4 sm:p-6 rounded-xl inline-block max-w-2xl">
            <p className="text-gold text-sm sm:text-base font-medium italic">
              "{t('submit_article.subtitle')}"
            </p>
          </div>
        </motion.header>

        <form onSubmit={handleSubmit} className="space-y-6 sm:space-y-8">
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-white dark:bg-dark-card p-6 sm:p-8 rounded-2xl shadow-xl border border-navy/5 dark:border-gold/10 space-y-6 sm:space-y-8"
          >
            <div className="border-b border-gray-100 dark:border-white/5 pb-4">
              <h2 className="text-lg sm:text-xl font-serif font-bold text-navy dark:text-white">{t('submit_article.content_title')}</h2>
            </div>
            
            <div className="grid grid-cols-1 gap-8">
              {/* Content Fields */}
              <div className="space-y-4 sm:space-y-6">
                <div className="space-y-4">
                  <div>
                    <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-navy/40 dark:text-gold/40 mb-2">
                      {t('submit_article.label_title')}
                    </label>
                    <input 
                      required 
                      name="title" 
                      value={formData.title} 
                      onChange={handleChange} 
                      placeholder="Enter the article title in English..."
                      className="w-full bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 px-4 py-3 rounded-lg focus:outline-none focus:border-gold transition-colors text-sm dark:text-white" 
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-navy/40 dark:text-gold/40 mb-2">
                      {t('submit_article.label_excerpt')}
                    </label>
                    <textarea 
                      required 
                      name="excerpt" 
                      value={formData.excerpt} 
                      onChange={handleChange} 
                      rows={3} 
                      placeholder="Enter a brief summary of the article in English..."
                      className="w-full bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 px-4 py-3 rounded-lg focus:outline-none focus:border-gold transition-colors text-sm dark:text-white" 
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-navy/40 dark:text-gold/40 mb-2">
                      {t('submit_article.label_body')}
                    </label>
                    <textarea 
                      required 
                      name="body" 
                      value={formData.body} 
                      onChange={handleChange} 
                      rows={10} 
                      placeholder="Write the full body of the article in English..."
                      className="w-full bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 px-4 py-3 rounded-lg focus:outline-none focus:border-gold transition-colors text-sm dark:text-white" 
                    />
                  </div>
                </div>
              </div>
            </div>
          </motion.div>

          {/* Metadata */}
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="bg-white dark:bg-dark-card p-6 sm:p-8 rounded-2xl shadow-xl border border-navy/5 dark:border-gold/10 grid grid-cols-1 md:grid-cols-2 gap-8"
          >
            <div className="space-y-6">
              <h2 className="text-lg sm:text-xl font-serif font-bold border-b border-gray-100 dark:border-white/5 pb-4 text-navy dark:text-white">{t('submit_article.category_media')}</h2>
              <div>
                <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-navy/40 dark:text-gold/40 mb-2">{t('submit_article.category')}</label>
                <select name="category" value={formData.category} onChange={handleChange} className="w-full bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 px-4 py-3 rounded-lg focus:outline-none focus:border-gold transition-colors text-sm dark:text-white">
                  <option value="uzbekistan">Uzbekistan politics</option>
                  <option value="global">Global politics</option>
                  <option value="opinion">Opinion & analysis</option>
                  <option value="historical">Historical analysis</option>
                </select>
              </div>
              <div>
                <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-navy/40 dark:text-gold/40 mb-2">{t('submit_article.image_url')}</label>
                <div className="relative">
                  <ImageIcon size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-gold" />
                  <input name="image_url" value={formData.image_url} onChange={handleChange} placeholder="https://example.com/image.jpg" className="w-full bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 pl-12 pr-4 py-3 rounded-lg focus:outline-none focus:border-gold transition-colors text-sm dark:text-white" />
                </div>
              </div>
              <div>
                <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-navy/40 dark:text-gold/40 mb-2">{t('submit_article.video_url')}</label>
                <div className="relative">
                  <Video size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-gold" />
                  <input name="video_url" value={formData.video_url} onChange={handleChange} placeholder="https://youtube.com/watch?v=..." className="w-full bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 pl-12 pr-4 py-3 rounded-lg focus:outline-none focus:border-gold transition-colors text-sm dark:text-white" />
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-center items-center p-6 sm:p-8 bg-navy/5 dark:bg-white/5 rounded-xl border border-dashed border-navy/10 dark:border-gold/20">
              <AlertCircle size={24} className="text-gold mb-4 sm:w-[32px] sm:h-[32px]" />
              <h4 className="text-[10px] sm:text-xs font-bold uppercase tracking-widest mb-2 text-navy dark:text-white">{t('submit_article.note_title')}</h4>
              <p className="text-[10px] sm:text-xs text-center text-gray-500 dark:text-gray-400 leading-relaxed">
                {t('submit_article.note_desc')}
              </p>
            </div>
          </motion.div>

          {error && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 p-4 rounded-xl flex items-center space-x-3 text-red-600 dark:text-red-400">
              <AlertCircle size={20} />
              <span className="text-sm font-medium">{error}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="btn-premium w-full sm:w-auto sm:px-12 py-4 flex items-center justify-center space-x-3 tracking-[0.2em]"
            >
              {loading ? (
                <Loader2 size={20} className="animate-spin" />
              ) : (
                <Send size={20} />
              )}
              <span>{t('submit_article.submit_btn')}</span>
            </button>
          </div>
        </form>
      </div>
    </PageWrapper>
  );
};
