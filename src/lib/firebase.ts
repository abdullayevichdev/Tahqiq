import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, OAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { initializeFirestore, getFirestore, collection, doc, onSnapshot, query, orderBy, limit, setDoc, updateDoc, getDoc, getDocs, where, Timestamp } from 'firebase/firestore';

// Firebase web config comes from Vite environment variables (see .env.example).
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

const firestoreDatabaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID || "(default)";

export const isFirebaseConfigured = !!firebaseConfig.apiKey && !!firebaseConfig.projectId;

if (!isFirebaseConfigured) {
  console.warn("Firebase configuration is missing. Please set VITE_FIREBASE_API_KEY and the other VITE_FIREBASE_* environment variables.");
}

export const app = isFirebaseConfigured ? initializeApp(firebaseConfig) : null;
export const auth = app ? getAuth(app) : null;
export const db = app
  ? (() => {
      const dbId = firestoreDatabaseId && firestoreDatabaseId !== "(default)" ? firestoreDatabaseId : undefined;
      try {
        return initializeFirestore(app, {
          experimentalForceLongPolling: true,
          experimentalAutoDetectLongPolling: false,
        }, dbId);
      } catch (e) {
        console.warn("Falling back to getFirestore:", e);
        return getFirestore(app, dbId);
      }
    })()
  : null;

// Re-export Firestore tools for easier use
export { collection, doc, onSnapshot, query, orderBy, limit, setDoc, updateDoc, getDoc, getDocs, where, Timestamp };

// Note: the site no longer signs visitors in anonymously. Public content is
// readable without an account, and an automatic anonymous sign-in used to
// replace the Google session of logged-in users on every page load.

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
export const appleProvider = new OAuthProvider('apple.com');
appleProvider.addScope('email');
appleProvider.addScope('name');

export const signInWithGoogle = async () => {
  if (!auth) throw new Error("Firebase is not configured. Please add environment variables.");
  return signInWithPopup(auth, googleProvider);
};

export const signInWithApple = async () => {
  if (!auth) throw new Error("Firebase is not configured. Please add environment variables.");
  return signInWithPopup(auth, appleProvider);
};

export const logOut = async () => {
  if (!auth) return;
  return signOut(auth);
};
