import React, { createContext, useContext, useReducer, useEffect } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { auth } from '../firebase';
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  sendEmailVerification, 
  sendPasswordResetEmail, 
  signOut as firebaseSignOut,
  onAuthStateChanged
} from 'firebase/auth';

const AuthContext = createContext();

const initialState = {
  user: null,
  token: null,
  loading: true,
  error: null,
  showCelebration: false,
  weakPassword: false
};

const authReducer = (state, action) => {
  switch (action.type) {
    case 'AUTH_START':
      return {
        ...state,
        loading: true,
        error: null
      };
    case 'AUTH_SUCCESS':
      return {
        ...state,
        user: action.payload.user,
        token: action.payload.token,
        loading: false,
        error: null,
        weakPassword: !!action.payload.weakPassword
      };
    case 'AUTH_FAILURE':
      return {
        ...state,
        user: null,
        token: null,
        loading: false,
        error: action.payload,
        weakPassword: false
      };
    case 'LOGOUT':
      return {
        ...state,
        user: null,
        token: null,
        loading: false,
        error: null,
        weakPassword: false
      };
    case 'UPDATE_USER':
      return {
        ...state,
        user: { ...state.user, ...action.payload }
      };
    case 'HIDE_CELEBRATION':
      return {
        ...state,
        showCelebration: false
      };
    default:
      return state;
  }
};

export const AuthProvider = ({ children }) => {
  const [state, dispatch] = useReducer(authReducer, initialState);

  // Listen to Firebase auth state changes to auto-load user on refresh/startup
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          // The axios interceptor in index.js will automatically attach the Firebase token
          const response = await axios.get('/api/auth/me');
          const token = await firebaseUser.getIdToken();
          dispatch({
            type: 'AUTH_SUCCESS',
            payload: {
              user: response.data.user,
              token,
              weakPassword: state.weakPassword
            }
          });
        } catch (error) {
          console.error('Failed to load user on auth state change:', error);
          dispatch({ type: 'AUTH_FAILURE', payload: null });
        }
      } else {
        dispatch({ type: 'AUTH_FAILURE', payload: null });
      }
    });

    return () => unsubscribe();
  }, []);

  const login = async (email, password) => {
    try {
      dispatch({ type: 'AUTH_START' });
      
      let userCredential;
      try {
        userCredential = await signInWithEmailAndPassword(auth, email, password);
      } catch (fbError) {
        console.error("Firebase Login Error:", fbError);
        const errorMsg = fbError.code === 'auth/invalid-credential' 
          ? 'Invalid email or password. If you have an old account, please try resetting your password.' 
          : 'Login failed. Please try again.';
        throw new Error(errorMsg);
      }
      
      const firebaseToken = await userCredential.user.getIdToken();
      
      // Include pending registration profile data if available (post-verification login)
      let profileData = {};
      try {
        const pending = localStorage.getItem('pendingRegistration');
        if (pending) {
          profileData = JSON.parse(pending);
        }
      } catch (e) {}
      
      const response = await axios.post('/api/auth/firebase-login', { firebaseToken, ...profileData }, { withCredentials: true });
      if (response.data && response.data.requires2FA) {
        if (response.data.twoFactorSession) {
          sessionStorage.setItem('twoFactorSession', response.data.twoFactorSession);
        }
        sessionStorage.setItem('twoFactorEmail', email);
        dispatch({ type: 'AUTH_FAILURE', payload: null });
        return { success: true, requires2FA: true };
      }
      
      const { token, user, weakPassword } = response.data;
      
      // Clear pending registration data on successful login
      localStorage.removeItem('pendingRegistration');
      localStorage.removeItem('pendingEmail');
      
      if (user.status === 'banned') {
        await firebaseSignOut(auth);
        dispatch({ type: 'AUTH_FAILURE', payload: 'Your account has been banned. Please contact support for assistance.' });
        toast.error('Your account has been banned. Please contact support for assistance.');
        return { success: false, error: 'Account banned' };
      }
      
      dispatch({
        type: 'AUTH_SUCCESS',
        payload: { user, token, weakPassword }
      });
      
      // Show welcome toast animation
      setTimeout(() => {
        let isArabic = false;
        try {
          const { i18n } = require('react-i18next');
          isArabic = i18n && i18n.language === 'ar';
        } catch (error) {
          isArabic = false;
        }
        const welcomeMessage = isArabic 
          ? `مرحباً بعودتك، ${user.name}! لنبدأ التعلم! 🎓`
          : `Welcome back, ${user.name}! Let's continue learning! 🎓`;
          
        window.dispatchEvent(new CustomEvent('show-welcome-toast', { detail: { message: welcomeMessage } }));
      }, 1000); 
      
      setTimeout(() => { toast.success('Login successful!'); }, 6000); 
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || error.message || 'Login failed';
      dispatch({ type: 'AUTH_FAILURE', payload: message });
      toast.error(message);
      return { success: false, error: message };
    }
  };

  const register = async (userData) => {
    try {
      dispatch({ type: 'AUTH_START' });
      
      const userCredential = await createUserWithEmailAndPassword(auth, userData.email, userData.password);
      await sendEmailVerification(userCredential.user);
      
      // Store profile data for MongoDB creation after email verification
      // (firebase-login requires a verified token, so we defer DB creation)
      localStorage.setItem('pendingRegistration', JSON.stringify({
        name: userData.name,
        phone: userData.phone,
        country: userData.country,
        city: userData.city,
        school: userData.school,
        role: userData.role
      }));
      localStorage.setItem('pendingEmail', userData.email);
      
      await firebaseSignOut(auth);
      dispatch({ type: 'AUTH_FAILURE', payload: null });
      toast.success('Registration successful! Please check your email to verify your account.');
      return { success: true };
    } catch (error) {
      console.error("Registration error", error);
      const apiMsg = error.response?.data?.message;
      const fbMsg = error.code === 'auth/email-already-in-use' ? 'Email already in use.' : error.message;
      const message = apiMsg || fbMsg || 'Registration failed';
      dispatch({ type: 'AUTH_FAILURE', payload: message });
      toast.error(message);
      return { success: false, error: message };
    }
  };

  const resendVerification = async (email, password) => {
    try {
      // If not currently signed in, try to sign in with provided credentials
      if (!auth.currentUser && email && password) {
        await signInWithEmailAndPassword(auth, email, password);
      }
      
      if (auth.currentUser) {
        await sendEmailVerification(auth.currentUser);
        toast.success('Verification email sent');
        return { success: true };
      } else {
        toast.error('Please enter your email and password to resend verification.');
        return { success: false, error: 'Not authenticated in Firebase' };
      }
    } catch (error) {
      const message = error.message || 'Failed to resend verification';
      toast.error(message);
      return { success: false, error: message };
    }
  };

  const forgotPassword = async (email) => {
    try {
      await sendPasswordResetEmail(auth, email);
      toast.success('Password reset email sent! Check your inbox.');
      return { success: true };
    } catch (error) {
      const message = error.message || 'Failed to send reset email';
      toast.error(message);
      return { success: false, error: message };
    }
  };

  const logout = async () => {
    try {
      await firebaseSignOut(auth);
    } catch (err) {
      console.error('Firebase signout error', err);
    }
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        sessionStorage.removeItem('twofa_warning_dismissed');
      }
    } catch (e) {}
    dispatch({ type: 'LOGOUT' });
    try { toast.success('Logged out successfully'); } catch (_) {}
  };

  const updateProfile = async (profileData) => {
    try {
      const response = await axios.put('/api/auth/profile', profileData);
      dispatch({ type: 'UPDATE_USER', payload: response.data.user });
      toast.success('Profile updated successfully');
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || error.response?.data?.errors?.[0]?.msg || 'Update failed';
      toast.error(message);
      return { success: false, error: message };
    }
  };

  // We can't update password via backend anymore, it must be done via Firebase SDK
  // We'll leave this unimplemented or direct users to forgot password for now.
  const updatePassword = async (passwordData) => {
    toast.error('Please use the forgot password feature to reset your password.');
    return { success: false, error: 'Not implemented' };
  };

  const deleteAccount = async () => {
    try {
      await axios.delete('/api/users/account');
      toast.success('Account deleted successfully');
      logout();
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to delete account';
      toast.error(message);
      return { success: false, error: message };
    }
  };

  const hideCelebration = () => {
    dispatch({ type: 'HIDE_CELEBRATION' });
  };

  const submitTwoFactor = async ({ code, rememberDevice, deviceName }) => {
    try {
      const twoFactorSession = sessionStorage.getItem('twoFactorSession');
      const email = sessionStorage.getItem('twoFactorEmail');
      const payload = { code, rememberDevice, deviceName, twoFactorSession, email };
      const response = await axios.post('/api/auth/login-2fa', payload, { withCredentials: true });
      const { token, user, weakPassword } = response.data;
      if (!token || !user) throw new Error('Invalid server response');
      
      dispatch({ type: 'AUTH_SUCCESS', payload: { user, token, weakPassword } });
      sessionStorage.removeItem('twoFactorSession');
      sessionStorage.removeItem('twoFactorEmail');
      toast.success('Login successful');
      return { success: true };
    } catch (error) {
      const message = error.response?.data?.message || '2FA verification failed';
      toast.error(message);
      return { success: false, error: message };
    }
  };

  const refreshUser = async () => {
    try {
      const fbUser = auth.currentUser;
      if (!fbUser) return { success: false };
      const token = await fbUser.getIdToken();
      const response = await axios.get('/api/auth/me');
      dispatch({ type: 'AUTH_SUCCESS', payload: { user: response.data.user, token } });
      return { success: true };
    } catch (e) {
      return { success: false };
    }
  };

  const value = {
    user: state.user,
    token: state.token,
    loading: state.loading,
    error: state.error,
    weakPassword: state.weakPassword,
    showCelebration: state.showCelebration,
    login,
    submitTwoFactor,
    register,
    logout,
    updateProfile,
    updatePassword,
    deleteAccount,
    resendVerification,
    forgotPassword,
    hideCelebration,
    refreshUser
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
