import React, { useState, useMemo, useEffect, useRef } from 'react';
import gsap from 'gsap';
import {
  signInWithPopup,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, getDocs, query, collection, limit } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { useNavigate, Navigate } from 'react-router-dom';
import { LogIn, ShieldCheck, AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { cn } from '../lib/utils';
import { Logo } from '../components/Logo';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { useSettings } from '../hooks/useSettings';
import { useAuth } from '../hooks/useAuth';
import heroDropoffImg from '../assets/images/hero_milk_dropoff_1795078323173.jpg';

export default function Login() {
  const { user, isAuthReady, effectiveRole } = useAuth();
  const { settings } = useSettings();
  const [isRegistering, setIsRegistering] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState('Cashier');
  const [error, setError] = useState('');
  const [errorTick, setErrorTick] = useState(0);
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const navigate = useNavigate();
  const loginRootRef = useRef<HTMLDivElement>(null);

  const raiseError = (msg: string) => {
    setError(msg);
    setErrorTick((n) => n + 1);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = gsap.context(() => {
      gsap.from('.gsap-login-card', {
        y: 24,
        opacity: 0,
        scale: 0.985,
        duration: 0.72,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
      gsap.from('.gsap-login-stagger', {
        y: 14,
        opacity: 0,
        duration: 0.55,
        stagger: 0.06,
        delay: 0.12,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });
    }, loginRootRef);

    return () => ctx.revert();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = gsap.context(() => {
      gsap.from('.gsap-login-form-panel', {
        y: 10,
        opacity: 0,
        duration: 0.34,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });
    }, loginRootRef);

    return () => ctx.revert();
  }, [isRegistering, showForgotPassword]);

  const passwordStrength = useMemo(() => {
    if (!password) return 0;
    let strength = 0;
    if (password.length >= 8) strength += 1;
    if (/[A-Z]/.test(password)) strength += 1;
    if (/[0-9]/.test(password)) strength += 1;
    if (/[^A-Za-z0-9]/.test(password)) strength += 1;
    return strength;
  }, [password]);

  const strengthLabel = ['Weak', 'Fair', 'Good', 'Strong', 'Very Strong'][passwordStrength];
  const strengthColor = ['bg-red-500', 'bg-orange-500', 'bg-yellow-500', 'bg-green-500', 'bg-emerald-600'][passwordStrength];

  const validateEmail = (value: string) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  };

  const getFriendlyErrorMessage = (err: any) => {
    const code = err.code;
    const message = err.message;

    switch (code) {
      case 'auth/user-not-found':
        return 'No account found with this email.';
      case 'auth/wrong-password':
        return 'Incorrect password. Please try again.';
      case 'auth/email-already-in-use':
        return 'This email is already registered.';
      case 'auth/weak-password':
        return 'Password should be at least 6 characters.';
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/network-request-failed':
        return 'Network error. Please check your connection.';
      case 'auth/popup-blocked':
        return 'Sign-in popup was blocked by your browser. Please allow popups for this site.';
      case 'auth/popup-closed-by-user':
        return 'The login window was closed before completion.';
      case 'auth/cancelled-by-user':
        return 'Login was cancelled.';
      default:
        console.error('Auth Error Details:', err);
        return message || 'An unexpected error occurred. Please try again.';
    }
  };

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const signedUser = result.user;

      const docRef = doc(db, 'users', signedUser.uid);
      const docSnap = await getDoc(docRef);

      const isFirstAdmin = signedUser.email?.toLowerCase() === 'mtaniwambura@gmail.com';

      if (!docSnap.exists()) {
        const usersSnap = await getDocs(query(collection(db, 'users'), limit(1)));
        const noUsersExist = usersSnap.empty;

        await setDoc(docRef, {
          fullName: signedUser.displayName || 'New User',
          username: signedUser.email?.split('@')[0] || 'user',
          role: isFirstAdmin || noUsersExist ? 'Super User' : 'Cashier',
          mccIds: [],
          status: isFirstAdmin || noUsersExist ? 'active' : 'pending',
          email: signedUser.email,
          createdAt: new Date().toISOString(),
        });
      } else if (isFirstAdmin) {
        await updateDoc(docRef, {
          role: 'Super User',
          status: 'active',
        });
      }

      if (isFirstAdmin) {
        navigate('/admin');
      } else {
        navigate('/dashboard');
      }
    } catch (err: any) {
      raiseError(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!validateEmail(email)) {
      raiseError('Please enter a valid email address.');
      return;
    }

    if (isRegistering && passwordStrength < 2) {
      raiseError('Please choose a stronger password.');
      return;
    }

    setLoading(true);
    try {
      if (isRegistering) {
        const result = await createUserWithEmailAndPassword(auth, email, password);
        const isFirstAdmin = email.toLowerCase() === 'mtaniwambura@gmail.com';

        const usersSnap = await getDocs(query(collection(db, 'users'), limit(1)));
        const noUsersExist = usersSnap.empty;

        await setDoc(doc(db, 'users', result.user.uid), {
          fullName,
          username: username || email.split('@')[0],
          role: isFirstAdmin || noUsersExist ? 'Super User' : role,
          mccIds: [],
          status: isFirstAdmin || noUsersExist ? 'active' : 'pending',
          email,
          createdAt: new Date().toISOString(),
        });
        setSuccess(
          isFirstAdmin || noUsersExist
            ? 'Super User account created! You can now sign in.'
            : 'Account created! Please wait for admin approval.'
        );
      } else {
        const result = await signInWithEmailAndPassword(auth, email, password);
        const isFirstAdmin = email.toLowerCase() === 'mtaniwambura@gmail.com';

        if (isFirstAdmin) {
          await updateDoc(doc(db, 'users', result.user.uid), {
            role: 'Super User',
            status: 'active',
          });
          navigate('/admin');
        } else {
          const docSnap = await getDoc(doc(db, 'users', result.user.uid));
          if (docSnap.exists() && (docSnap.data().role === 'Super User' || docSnap.data().role === 'Admin')) {
            navigate('/admin');
          } else {
            navigate('/dashboard');
          }
        }
      }
    } catch (err: any) {
      raiseError(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateEmail(email)) {
      raiseError('Please enter your email address first.');
      return;
    }
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      await sendPasswordResetEmail(auth, email);
      setSuccess('Password reset email sent! Please check your inbox.');
      setTimeout(() => setShowForgotPassword(false), 5000);
    } catch (err: any) {
      raiseError(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (isAuthReady && user) {
    const portalTarget = effectiveRole === 'Super User' || effectiveRole === 'Admin' ? '/admin' : '/dashboard';
    return <Navigate to={portalTarget} replace />;
  }

  return (
    <div
      ref={loginRootRef}
      className="min-h-dvh bg-[#FFFFFF] flex items-center justify-center relative overflow-hidden p-3 sm:p-6"
    >
      {/* Split Two-Half Background: Crimson Photo Half + Clean White Half */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none flex flex-col md:flex-row"
      >
        {/* Red Half — Dairy Backdrop Photo Veiled in Translucent Crimson Red */}
        <div className="relative w-full h-1/2 md:w-1/2 md:h-full overflow-hidden bg-[#98000b]">
          <img
            src={settings.loginBgUrl || heroDropoffImg}
            alt=""
            className="absolute inset-0 w-full h-full object-cover object-center scale-[1.02]"
          />
          <div className="absolute inset-0 bg-gradient-to-br from-[#C0171A]/82 via-[#98000b]/78 to-[#7A0008]/86 backdrop-blur-[2px]" />
        </div>

        {/* White Half — Clean Solid Brand White */}
        <div className="w-full h-1/2 md:w-1/2 md:h-full bg-[#FFFFFF]" />
      </div>

      {/* White & Crimson Neumorphic Login Card */}
      <div className="gsap-login-card relative z-10 w-full max-w-4xl flex flex-col md:flex-row items-stretch gap-0 shadow-[0_28px_64px_-16px_rgba(120,0,8,0.32),0_8px_24px_-6px_rgba(15,23,42,0.12),inset_0_1px_0_rgba(255,255,255,0.9)] border border-primary/15 rounded-2xl overflow-hidden bg-white">
        {/* Sidebar Branding — Translucent Jamukaya Crimson Glass */}
        <div className="md:w-5/12 bg-gradient-to-br from-[#C0171A]/92 via-[#AA1114]/90 to-[#8C0609]/94 backdrop-blur-xl p-6 sm:p-7 md:p-8 flex flex-col justify-between gap-6 text-white border-b md:border-b-0 md:border-r border-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] shrink-0">
          <div className="gsap-login-stagger flex-1 flex items-center justify-center py-2 md:py-4">
            <Logo
              variant="white"
              className="w-full max-w-[260px] md:max-w-full h-24 sm:h-28 md:h-40 object-contain mx-auto"
            />
          </div>

          <div className="gsap-login-stagger shrink-0">
            <div className="flex items-center gap-3 bg-white/15 backdrop-blur-md p-3.5 rounded-xl border border-white/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.32),0_8px_20px_-6px_rgba(68,0,4,0.38)]">
              <div className="p-2 bg-secondary-container rounded-lg text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_2px_6px_rgba(0,0,0,0.2)] shrink-0">
                <ShieldCheck size={18} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold leading-tight text-white">Secure Cold-Chain Portal</p>
                <p className="text-[11px] font-medium text-white/85 mt-0.5">Authenticated Operations</p>
              </div>
            </div>
          </div>
        </div>

        {/* Form area — Clean Pure White Neumorphic Canvas */}
        <div className="md:flex-1 neu-scope bg-gradient-to-br from-[#FFFFFF] to-[#FAFBFD] backdrop-blur-xl p-5 sm:p-7 md:p-8 gsap-login-form-panel">
          <div className="mb-6 gsap-login-stagger text-center">
            <h2 className="text-2xl sm:text-3xl md:text-[2rem] font-black text-primary leading-[1.12] tracking-tight text-balance">
              {showForgotPassword
                ? 'Reset Password'
                : isRegistering
                  ? 'Create Account'
                  : settings.systemName || 'MCC Management System'}
            </h2>
            {showForgotPassword && (
              <p className="text-xs font-semibold text-on-surface-variant mt-1.5">
                Enter your email to receive a reset link
              </p>
            )}
            <div className="h-1 w-16 bg-secondary-container mx-auto mt-3 rounded-sm" aria-hidden="true" />
          </div>

          {error && (
            <div
              key={errorTick}
              className="mb-4 p-2.5 bg-red-50 border border-primary/30 text-primary rounded-lg flex items-center gap-2 text-xs font-semibold animate-error-shake"
            >
              <AlertCircle size={14} className="shrink-0" /> {error}
            </div>
          )}

          {success && (
            <div className="mb-4 p-2.5 bg-green-50 border border-green-200 text-green-700 rounded-lg flex items-center gap-2 text-xs font-semibold animate-micro-pop">
              <CheckCircle2 size={14} className="shrink-0 animate-check-draw" /> {success}
            </div>
          )}

          {showForgotPassword ? (
            <form onSubmit={handleForgotPassword} className="space-y-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="login-reset-email"
                  className={cn(
                    'block text-xs font-semibold ml-0.5 transition-colors duration-150',
                    focusedField === 'reset-email' ? 'text-primary' : 'text-on-surface-variant'
                  )}
                >
                  Email Address
                </label>
                <div
                  className={cn(
                    'relative rounded-xl border transition-all duration-150',
                    focusedField === 'reset-email'
                      ? 'bg-[#FFFFFF] border-primary ring-2 ring-primary/15 shadow-sm'
                      : 'neu-inset border-primary/20 hover:border-primary/40'
                  )}
                >
                  <input
                    id="login-reset-email"
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onFocus={() => setFocusedField('reset-email')}
                    onBlur={() => setFocusedField(null)}
                    className="w-full px-3 py-2.5 bg-transparent border-none focus:outline-none font-semibold text-sm text-on-surface"
                    placeholder="email@example.com"
                  />
                </div>
              </div>
              <button
                disabled={loading}
                type="submit"
                className="w-full bg-primary text-white font-bold py-3 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-70 mt-2 cursor-pointer"
              >
                {loading ? (
                  <LiquidPillLoader inline tone="white" size="xs" label="Sending Reset Link..." />
                ) : (
                  <>
                    Send Reset Link
                    <LogIn size={18} />
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowForgotPassword(false)}
                className="w-full text-xs font-semibold text-on-surface-variant hover:text-primary py-1.5 transition-colors mt-1 cursor-pointer"
              >
                Back to Login
              </button>
            </form>
          ) : (
            <form onSubmit={handleEmailAuth} className="space-y-3">
              {isRegistering && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="login-fullname"
                        className={cn(
                          'block text-xs font-semibold ml-0.5 transition-colors duration-150',
                          focusedField === 'fullName' ? 'text-primary' : 'text-on-surface-variant'
                        )}
                      >
                        Full Name
                      </label>
                      <div
                        className={cn(
                          'relative rounded-xl border transition-all duration-150',
                          focusedField === 'fullName'
                            ? 'bg-[#FFFFFF] border-primary ring-2 ring-primary/15 shadow-sm'
                            : 'neu-inset border-primary/20 hover:border-primary/40'
                        )}
                      >
                        <input
                          id="login-fullname"
                          required
                          type="text"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          onFocus={() => setFocusedField('fullName')}
                          onBlur={() => setFocusedField(null)}
                          className="w-full px-3 py-2.5 bg-transparent border-none focus:outline-none font-semibold text-sm text-on-surface"
                          placeholder="John Doe"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="login-username"
                        className={cn(
                          'block text-xs font-semibold ml-0.5 transition-colors duration-150',
                          focusedField === 'username' ? 'text-primary' : 'text-on-surface-variant'
                        )}
                      >
                        Username
                      </label>
                      <div
                        className={cn(
                          'relative rounded-xl border transition-all duration-150',
                          focusedField === 'username'
                            ? 'bg-[#FFFFFF] border-primary ring-2 ring-primary/15 shadow-sm'
                            : 'neu-inset border-primary/20 hover:border-primary/40'
                        )}
                      >
                        <input
                          id="login-username"
                          required
                          type="text"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          onFocus={() => setFocusedField('username')}
                          onBlur={() => setFocusedField(null)}
                          className="w-full px-3 py-2.5 bg-transparent border-none focus:outline-none font-semibold text-sm text-on-surface"
                          placeholder="johndoe"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="login-role"
                      className={cn(
                        'block text-xs font-semibold ml-0.5 transition-colors duration-150',
                        focusedField === 'role' ? 'text-primary' : 'text-on-surface-variant'
                      )}
                    >
                      Role
                    </label>
                    <div
                      className={cn(
                        'relative rounded-xl border transition-all duration-150',
                        focusedField === 'role'
                          ? 'bg-[#FFFFFF] border-primary ring-2 ring-primary/15 shadow-sm'
                          : 'neu-inset border-primary/20 hover:border-primary/40'
                      )}
                    >
                      <select
                        id="login-role"
                        value={role}
                        onChange={(e) => setRole(e.target.value)}
                        onFocus={() => setFocusedField('role')}
                        onBlur={() => setFocusedField(null)}
                        className="w-full px-3 py-2.5 bg-transparent border-none focus:outline-none font-semibold text-sm text-on-surface appearance-none"
                      >
                        <option value="Cashier">Cashier</option>
                        <option value="Quality Controller">Quality Controller</option>
                        <option value="Supervisor">Supervisor</option>
                        <option value="Manager">Manager</option>
                        <option value="Director">Director</option>
                        <option value="Milk Receiving Unit (MRU)">Milk Receiving Unit (MRU)</option>
                        <option value="Field Extension Officer">Field Extension Officer</option>
                        <option value="Viewer">Viewer</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="login-email"
                  className={cn(
                    'block text-xs font-semibold ml-0.5 transition-colors duration-150',
                    focusedField === 'email' ? 'text-primary' : 'text-on-surface-variant'
                  )}
                >
                  Email
                </label>
                <div
                  className={cn(
                    'relative rounded-xl border transition-all duration-150',
                    focusedField === 'email'
                      ? 'bg-[#FFFFFF] border-primary ring-2 ring-primary/15 shadow-sm'
                      : 'neu-inset border-primary/20 hover:border-primary/40'
                  )}
                >
                  <input
                    id="login-email"
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onFocus={() => setFocusedField('email')}
                    onBlur={() => setFocusedField(null)}
                    className="w-full px-3 py-2.5 bg-transparent border-none focus:outline-none font-semibold text-sm text-on-surface"
                    placeholder="email@example.com"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between items-center mb-0.5">
                  <label
                    htmlFor="login-password"
                    className={cn(
                      'block text-xs font-semibold ml-0.5 transition-colors duration-150',
                      focusedField === 'password' ? 'text-primary' : 'text-on-surface-variant'
                    )}
                  >
                    Password
                  </label>
                  {!isRegistering && (
                    <button
                      type="button"
                      onClick={() => setShowForgotPassword(true)}
                      className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div
                  className={cn(
                    'relative rounded-xl border transition-all duration-150',
                    focusedField === 'password'
                      ? 'bg-[#FFFFFF] border-primary ring-2 ring-primary/15 shadow-sm'
                      : 'neu-inset border-primary/20 hover:border-primary/40'
                  )}
                >
                  <input
                    id="login-password"
                    required
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onFocus={() => setFocusedField('password')}
                    onBlur={() => setFocusedField(null)}
                    className="w-full px-3 py-2.5 pr-9 bg-transparent border-none focus:outline-none font-semibold text-sm text-on-surface"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className={cn(
                      'absolute right-3 top-1/2 -translate-y-1/2 transition-colors cursor-pointer',
                      focusedField === 'password'
                        ? 'text-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    )}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                {isRegistering && password && (
                  <div className="space-y-1 mt-1 px-0.5">
                    <div className="flex justify-between items-center text-[11px] font-semibold text-on-surface-variant">
                      <span>Strength: {strengthLabel}</span>
                    </div>
                    <div className="h-1 w-full bg-primary/15 rounded-full overflow-hidden flex gap-0.5">
                      {[1, 2, 3, 4].map((i) => (
                        <div
                          key={i}
                          className={cn(
                            'h-full flex-1 transition-colors duration-300',
                            i <= passwordStrength ? strengthColor : 'bg-transparent'
                          )}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <button
                disabled={loading}
                type="submit"
                className="w-full bg-primary text-white font-bold py-3 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-70 mt-2 cursor-pointer"
              >
                {loading ? (
                  <LiquidPillLoader inline tone="white" size="xs" label={isRegistering ? 'Creating Account...' : 'Signing In...'} />
                ) : (
                  <>
                    {isRegistering ? 'Complete Sign Up' : 'Sign In'}
                    <LogIn size={16} />
                  </>
                )}
              </button>
            </form>
          )}

          {!showForgotPassword && (
            <div className="mt-5 flex flex-col gap-2.5">
              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-primary/15"></span>
                </div>
                <div className="relative flex justify-center text-xs font-medium">
                  <span className="bg-[#FFFFFF] px-3 text-on-surface-variant">Or continue with</span>
                </div>
              </div>

              <button
                onClick={handleGoogleLogin}
                disabled={loading}
                className="w-full bg-[#FFFFFF] border border-primary/20 text-on-surface font-bold py-2.5 rounded-xl flex items-center justify-center gap-2 hover:bg-primary/5 transition-colors text-xs shadow-sm cursor-pointer disabled:opacity-60"
              >
                <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="Google" className="w-4 h-4" />
                Sign in with Google
              </button>

              <button
                onClick={() => {
                  setIsRegistering(!isRegistering);
                  setError('');
                  setSuccess('');
                }}
                className="text-xs text-primary font-semibold text-center hover:bg-primary/5 py-2 rounded-lg transition-colors cursor-pointer"
              >
                {isRegistering ? 'Already have an account? Sign In' : 'Need access? Request an Account'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
