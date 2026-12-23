import { useState, useEffect, useRef } from "react";
import { X, UserPlus, LogIn, AlertCircle, CheckCircle2, Send, KeyRound, ShieldCheck, ArrowLeft, RefreshCw, Mail, Eye, EyeOff, Fingerprint, Sparkles } from "lucide-react";
import { api } from "../api";
import { loginWithPasskey, registerDevicePasskey, isPasskeySupported } from "../utils/passkeyClient";
import { triggerClientLockdown } from "../utils/antiTamperDefense";
import FsmHexLogo from "./FsmHexLogo";

const TelegramIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
    <path
      d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.37.74-.56 2.92-1.27 4.86-2.11 5.83-2.51 2.77-1.15 3.35-1.35 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24-.03.42z"
      fill="#2AABEE"
    />
  </svg>
);

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" style={{ flexShrink: 0, marginRight: "8px" }}>
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
  </svg>
);

export default function AuthModal({
  isOpen,
  onClose,
  onAuthSuccess,
  currentUser = null,
  initialTab = "signin",
  isMaintenanceMode = false,
}) {
  const [tab, setTab] = useState(isMaintenanceMode ? "signin" : initialTab); // 'signin', 'signup', or 'forgot'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [successMsg, setSuccessMsg] = useState(null);
  const [purgedAccountNotice, setPurgedAccountNotice] = useState(false);

  const clearFieldError = (field) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setError(null);
    setPurgedAccountNotice(false);
  };

  const setFormError = (errOrMsg, fallbackField = null) => {
    if (!errOrMsg) {
      setError(null);
      setFieldErrors({});
      return;
    }

    const msg = typeof errOrMsg === "string" ? errOrMsg : (errOrMsg?.data?.message || errOrMsg?.message || "An error occurred.");
    const lower = String(msg).toLowerCase();

    // 🔒 Full Screen Security Lockdown if User Account is Blocked
    if (lower.includes("blocked")) {
      triggerClientLockdown(msg, {
        policyName: "Account Block Policy (Administrative Ban)",
        durationLabel: "Permanent / Admin Review",
        autoReleasePolicy: "Contact Administrator via Help Desk",
        adminPardon: "Can be instantly pardoned by Administrator upon review",
        incidentId: `FSM-BAN-${Date.now().toString(36).toUpperCase()}`,
      });
      return;
    }

    // 1. First Priority: Check if backend explicitly provided invalid field key
    let targetField = errOrMsg?.field || errOrMsg?.data?.field || null;

    // 2. Map generic field keys from backend to current tab's exact input field
    if (targetField === "email") {
      if (tab === "signin") targetField = "signInIdentifier";
      else if (tab === "forgot") targetField = "forgotEmail";
      else targetField = "email";
    } else if (targetField === "mobile") {
      if (isGoogleOnboarding) targetField = "googleMobile";
      else if (tab === "forgot") targetField = forgotMode === "telebot" ? "forgotMobile" : "forgotEmail";
      else targetField = "mobile";
    } else if (targetField === "password") {
      if (tab === "signin") targetField = "signInPassword";
      else if (tab === "forgot") targetField = "forgotNewPassword";
      else targetField = "signUpPassword";
    } else if (targetField === "college") {
      if (isGoogleOnboarding) targetField = "googleCollege";
      else targetField = "college";
    } else if (targetField === "year") {
      if (isGoogleOnboarding) targetField = "googleYear";
      else targetField = "year";
    }

    // 3. Second Priority: Intelligent Message Content Disambiguation (Prevents wrong field highlight)
    if (!targetField) {
      if (
        lower.includes("email") ||
        lower.includes("e-mail") ||
        lower.includes("gmail") ||
        lower.includes("@") ||
        lower.includes("mail address")
      ) {
        if (tab === "signin") targetField = "signInIdentifier";
        else if (tab === "forgot") targetField = "forgotEmail";
        else targetField = "email";
      } else if (
        lower.includes("mobile") ||
        lower.includes("phone") ||
        lower.includes("10-digit") ||
        lower.includes("mobile number") ||
        lower.includes("phone number")
      ) {
        if (isGoogleOnboarding) targetField = "googleMobile";
        else if (tab === "forgot") targetField = forgotMode === "telebot" ? "forgotMobile" : "forgotEmail";
        else targetField = "mobile";
      } else if (
        lower.includes("password") ||
        lower.includes("credentials") ||
        lower.includes("passphrase") ||
        lower.includes("secret")
      ) {
        if (tab === "signin") targetField = "signInPassword";
        else if (tab === "forgot") targetField = "forgotNewPassword";
        else targetField = "signUpPassword";
      } else if (
        lower.includes("full name") ||
        (lower.includes("name") && !lower.includes("college") && !lower.includes("university") && !lower.includes("username") && !lower.includes("user"))
      ) {
        targetField = "name";
      } else if (
        lower.includes("college") ||
        lower.includes("university") ||
        lower.includes("institute")
      ) {
        targetField = isGoogleOnboarding ? "googleCollege" : "college";
      } else if (
        lower.includes("academic year") ||
        (lower.includes("year") && !lower.includes("already"))
      ) {
        targetField = isGoogleOnboarding ? "googleYear" : "year";
      } else if (
        lower.includes("otp") ||
        lower.includes("passcode") ||
        lower.includes("verification code") ||
        lower.includes("recovery code")
      ) {
        if (tab === "signin") targetField = "loginOtpCode";
        else if (tab === "forgot") targetField = forgotTgOtpStep ? "forgotTgOtpCode" : "forgotOtpCode";
        else targetField = regTgStep ? "regTgOtpCode" : "signUpOtpCode";
      } else if (
        tab === "signin" &&
        (lower.includes("not found") || lower.includes("no account") || lower.includes("no registered student") || lower.includes("user does not exist"))
      ) {
        targetField = "signInIdentifier";
      }
    }

    // 4. Third Priority: Fallback to caller-provided field only if neither server nor message inspection matched
    if (!targetField && fallbackField) {
      targetField = fallbackField;
    }

    if (targetField) {
      // If error is about a Step 1 field (e.g. email/mobile already registered) but student is on OTP screen, bring them back so they can see and edit the field!
      if (regTgStep && (targetField === "name" || targetField === "mobile" || targetField === "email" || targetField === "college" || targetField === "year" || targetField === "signUpPassword")) {
        setRegTgStep(false);
      }
      if (signUpOtpStep && (targetField === "name" || targetField === "mobile" || targetField === "email" || targetField === "college" || targetField === "year" || targetField === "signUpPassword")) {
        setSignUpOtpStep(false);
      }
      if (forgotTgOtpStep && (targetField === "forgotMobile" || targetField === "forgotEmail")) {
        setForgotTgOtpStep(false);
      }
      if (forgotOtpStep && targetField === "forgotEmail") {
        setForgotOtpStep(false);
      }

      setFieldErrors({ [targetField]: msg });
      setError(msg);

      setTimeout(() => {
        const el =
          document.getElementById(`field-group-${targetField}`) ||
          document.getElementById(`field-group-${targetField}-email`) ||
          document.getElementById(`input-${targetField}`) ||
          document.getElementById(`input-${targetField}-email`) ||
          document.getElementById("auth-bottom-error-banner") ||
          document.getElementById("auth-top-error-banner");
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          const input = el.tagName === "INPUT" || el.tagName === "SELECT" ? el : el.querySelector("input, select");
          if (input) input.focus();
        }
      }, 70);
    } else {
      setError(msg);
      setFieldErrors({});
      setTimeout(() => {
        const el = document.getElementById("auth-bottom-error-banner") || document.getElementById("auth-top-error-banner");
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }, 70);
    }
  };

  const FieldNotice = ({ fieldKey }) => {
    const msg = fieldErrors[fieldKey];
    if (!msg) return null;
    return (
      <div
        className="fsm-field-error-banner"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          background: "#fef2f2",
          border: "1.5px solid #ef4444",
          color: "#b91c1c",
          padding: "7px 12px",
          borderRadius: "8px",
          fontSize: "0.8rem",
          fontWeight: 700,
          marginBottom: "8px",
          marginTop: "4px",
          boxShadow: "0 2px 10px rgba(239, 68, 68, 0.12)",
          animation: "fadeIn 0.2s ease",
        }}
      >
        <AlertCircle size={15} style={{ flexShrink: 0, color: "#dc2626" }} />
        <span style={{ lineHeight: 1.35 }}>{msg}</span>
      </div>
    );
  };

  // Google Sign-In & Onboarding State
  const [googleUser, setGoogleUser] = useState(null);
  const [isGoogleOnboarding, setIsGoogleOnboarding] = useState(false);
  const [googleName, setGoogleName] = useState("");
  const [googleMobile, setGoogleMobile] = useState("");
  const [googleCollege, setGoogleCollege] = useState("");
  const [googleYear, setGoogleYear] = useState("1st Year");

  // Sign In Form State
  const [signInIdentifier, setSignInIdentifier] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [loginOtpStep, setLoginOtpStep] = useState(false);
  const [loginOtpCode, setLoginOtpCode] = useState("");
  const [loginTargetEmail, setLoginTargetEmail] = useState("");

  // Passkey Biometrics State
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [regPasskeyLoading, setRegPasskeyLoading] = useState(false);
  const [supportsPasskey, setSupportsPasskey] = useState(true);
  const [showPostRegPasskeyPrompt, setShowPostRegPasskeyPrompt] = useState(false);
  const [postRegUser, setPostRegUser] = useState(null);

  // Preferred login mode: prioritizes passkey if user has set it up or saved preference
  const [loginViewMode, setLoginViewMode] = useState(() => {
    if (typeof window !== "undefined") {
      const pref = localStorage.getItem("academic_vault_login_pref");
      if (pref === "passkey") return "passkey";
      if (pref === "password") return "password";
      if (localStorage.getItem("academic_vault_has_passkey") === "true") return "passkey";
    }
    return "password";
  });

  useEffect(() => {
    isPasskeySupported().then((supported) => setSupportsPasskey(supported));
  }, []);

  // Pre-warm Google Identity Services when modal opens so 1-Click Google Sign-In is instantaneous
  useEffect(() => {
    if (isOpen) {
      ensureGoogleScript(8000).catch(() => {});
    }
  }, [isOpen]);

  const handlePasskeySignIn = async () => {
    try {
      setPasskeyLoading(true);
      setError(null);
      setFieldErrors({});
      setSuccessMsg(null);
      const res = await loginWithPasskey(signInIdentifier?.trim() || "");
      if (res && res.success) {
        localStorage.setItem("academic_vault_has_passkey", "true");
        localStorage.setItem("academic_vault_login_pref", "passkey");
        setSuccessMsg(res.message || "Passkey biometric authentication successful!");
        if (onAuthSuccess) onAuthSuccess(res.user, res.token);
        onClose();
      }
    } catch (err) {
      if (err.message && !err.message.includes("cancelled")) {
        setFormError(err.message || "Biometric authentication failed. You can sign in with password below.");
      }
    } finally {
      setPasskeyLoading(false);
    }
  };

  const prevIsOpenRef = useRef(false);

  // Helper: Transition cleanly to login page with pre-filled identifier & status
  const transitionToLoginPage = (user, preferredMode = "password", message = "") => {
    setShowPostRegPasskeyPrompt(false);
    setPostRegUser(null);
    setSignUpOtpStep(false);
    setSignUpOtpCode("");
    setRegTgStep(false);
    setRegTgOtpCode("");
    setIsGoogleOnboarding(false);

    // Switch card to Sign In tab (front face)
    setTab("signin");

    // Set preferred login view mode
    setLoginViewMode(preferredMode);
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("academic_vault_login_pref", preferredMode);
    }

    // Pre-fill email or mobile into sign-in field
    const userIdentifier = user?.email || user?.mobile || email.trim().toLowerCase() || mobile.trim() || "";
    if (userIdentifier) {
      setSignInIdentifier(userIdentifier);
    }
    setSignInPassword("");

    // Clear errors and display friendly success message
    setError(null);
    setFieldErrors({});
    if (message) {
      setSuccessMsg(message);
    }

    // Clean URL query params if any
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("auth")) {
        url.searchParams.delete("auth");
        window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ""));
      }
    } catch (_) {}
  };

  // Helper: Complete post-registration authentication and enter the logged-in app directly (no re-login needed)
  const completeAuthenticatedSession = (user, overrides = {}) => {
    setShowPostRegPasskeyPrompt(false);
    setPostRegUser(null);
    setSignUpOtpStep(false);
    setSignUpOtpCode("");
    setRegTgStep(false);
    setRegTgOtpCode("");
    setIsGoogleOnboarding(false);
    setError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("auth")) {
        url.searchParams.delete("auth");
        window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ""));
      }
    } catch (_) {}

    if (user) {
      const finalUser = { ...user, ...overrides };
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("vault_last_active", String(Date.now()));
      }
      if (onAuthSuccess) onAuthSuccess(finalUser);
      if (onClose) onClose();
    } else {
      transitionToLoginPage(null, "password", "✅ Account created successfully! Please sign in.");
    }
  };

  // Register Passkey right after successful account signup
  const handlePostRegEnablePasskey = async () => {
    try {
      setRegPasskeyLoading(true);
      setError(null);
      setFieldErrors({});
      setSuccessMsg(null);
      await registerDevicePasskey("", "registration");
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("academic_vault_has_passkey", "true");
        localStorage.setItem("academic_vault_login_pref", "passkey");
      }
      const savedUser = postRegUser;
      completeAuthenticatedSession(savedUser, { hasPasskey: true });
    } catch (err) {
      if (err.message && (err.message.includes("cancelled") || err.message.includes("NotAllowedError"))) {
        setError("Biometric prompt was cancelled. You can retry or click 'Skip for Now & Continue' below to enter your dashboard.");
      } else {
        setError(err.message || "Failed to set up passkey on this device.");
      }
    } finally {
      setRegPasskeyLoading(false);
    }
  };

  const handlePostRegSkipPasskey = () => {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("academic_vault_login_pref", "password");
    }
    const savedUser = postRegUser;
    completeAuthenticatedSession(savedUser);
  };

  const handleRegistrationSuccess = (authenticatedUser) => {
    if (!authenticatedUser) {
      transitionToLoginPage(null, "password", "✅ Account created successfully! Please sign in.");
      return;
    }
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("vault_last_active", String(Date.now()));
      localStorage.setItem("academic_vault_login_pref", "password");
    }

    // Automatic close of all signup OTP steps
    setSignUpOtpStep(false);
    setSignUpOtpCode("");
    setRegTgStep(false);
    setRegTgOtpCode("");

    // Always ask user if they want to activate 1-Click Biometric Passkey on this device (Telegram Bot, Email OTP, Google)
    if (supportsPasskey && !authenticatedUser.hasPasskey) {
      setPostRegUser(authenticatedUser);
      setShowPostRegPasskeyPrompt(true);
      setTab("signin");
      setIsGoogleOnboarding(false);
      setError(null);
      setFieldErrors({});
      setSuccessMsg(null);
    } else {
      // If passkey is not supported or already setup, directly enter the logged-in dashboard!
      completeAuthenticatedSession(authenticatedUser);
    }
  };

  // Forgot Password State
  const [forgotMode, setForgotMode] = useState("telebot"); // "telebot" | "email"
  const [forgotMobile, setForgotMobile] = useState("");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotOtpStep, setForgotOtpStep] = useState(false);
  const [forgotOtpCode, setForgotOtpCode] = useState("");
  const [forgotNewPassword, setForgotNewPassword] = useState("");
  const [showForgotNewPassword, setShowForgotNewPassword] = useState(false);
  const [forgotTgToken, setForgotTgToken] = useState("");
  const [forgotTgBotLink, setForgotTgBotLink] = useState("");
  const [forgotTgOtpStep, setForgotTgOtpStep] = useState(false);
  const [forgotTgOtpCode, setForgotTgOtpCode] = useState("");

  // Sign Up Form State
  const [regMode, setRegMode] = useState("telebot"); // "telebot" | "email"
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [college, setCollege] = useState("");
  const [year, setYear] = useState("1st Year");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [signUpOtpStep, setSignUpOtpStep] = useState(false);
  const [signUpOtpCode, setSignUpOtpCode] = useState("");
  const [regTgToken, setRegTgToken] = useState("");
  const [regTgBotLink, setRegTgBotLink] = useState("");
  const [regTgStep, setRegTgStep] = useState(false);
  const [regTgOtpCode, setRegTgOtpCode] = useState("");

  // Reset all fields across all forms (Sign In, Sign Up, Forgot Password, Google Onboarding)
  const resetAllFormFields = () => {
    setSignInIdentifier("");
    setSignInPassword("");
    setShowSignInPassword(false);
    setLoginOtpStep(false);
    setLoginOtpCode("");
    setLoginTargetEmail("");

    setName("");
    setMobile("");
    setEmail("");
    setCollege("");
    setYear("1st Year");
    setSignUpPassword("");
    setShowSignUpPassword(false);
    setSignUpOtpStep(false);
    setSignUpOtpCode("");
    setRegTgStep(false);
    setRegTgOtpCode("");
    setRegTgToken("");
    setRegTgBotLink("");

    setForgotMobile("");
    setForgotEmail("");
    setForgotOtpStep(false);
    setForgotOtpCode("");
    setForgotNewPassword("");
    setShowForgotNewPassword(false);
    setForgotTgOtpStep(false);
    setForgotTgOtpCode("");
    setForgotTgToken("");
    setForgotTgBotLink("");

    setIsGoogleOnboarding(false);
    setGoogleUser(null);
    setGoogleName("");
    setGoogleMobile("");
    setGoogleCollege("");
    setGoogleYear("1st Year");

    setShowPostRegPasskeyPrompt(false);
    setPostRegUser(null);
    setRegPasskeyLoading(false);
    setPasskeyLoading(false);

    setError(null);
    setSuccessMsg(null);
    setFieldErrors({});
    setPurgedAccountNotice(false);
  };

  // Reset Sign Up form fields when user switches between Tele Bot and Email
  const resetSignUpFields = () => {
    setName("");
    setMobile("");
    setEmail("");
    setCollege("");
    setYear("1st Year");
    setSignUpPassword("");
    setShowSignUpPassword(false);
    setSignUpOtpStep(false);
    setSignUpOtpCode("");
    setRegTgStep(false);
    setRegTgOtpCode("");
    setRegTgToken("");
    setRegTgBotLink("");
    setError(null);
    setSuccessMsg(null);
    setFieldErrors({});
  };

  // Reset Forgot Password form fields when user switches between Tele Bot and Email
  const resetForgotFields = () => {
    setForgotMobile("");
    setForgotEmail("");
    setForgotOtpStep(false);
    setForgotOtpCode("");
    setForgotNewPassword("");
    setShowForgotNewPassword(false);
    setForgotTgOtpStep(false);
    setForgotTgOtpCode("");
    setForgotTgToken("");
    setForgotTgBotLink("");
    setError(null);
    setSuccessMsg(null);
    setFieldErrors({});
  };

  useEffect(() => {
    if (isOpen && !prevIsOpenRef.current) {
      if (currentUser && !showPostRegPasskeyPrompt) {
        onClose();
        return;
      }
      resetAllFormFields();
      setTab(isMaintenanceMode ? "signin" : initialTab);
      const hasPasskeyPref =
        typeof window !== "undefined" &&
        (localStorage.getItem("academic_vault_login_pref") === "passkey" ||
          localStorage.getItem("academic_vault_has_passkey") === "true");
      setLoginViewMode(hasPasskeyPref ? "passkey" : "password");
    } else if (isOpen && currentUser && !showPostRegPasskeyPrompt && !postRegUser) {
      onClose();
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, currentUser, showPostRegPasskeyPrompt, initialTab, isMaintenanceMode, onClose, postRegUser]);

  // Clear any legacy session storage on mount to guarantee fresh forms
  useEffect(() => {
    try { sessionStorage.removeItem("fsm_pending_tg_reg"); } catch {}
  }, []);

  // Auto-poll Telegram password recovery status to auto-populate 6-digit OTP code (< 2s)
  useEffect(() => {
    if (!isOpen || tab !== "forgot" || !forgotTgOtpStep) return;
    let isCancelled = false;

    const checkResetStatus = async () => {
      try {
        const res = await api.pollTelegramResetStatus({
          resetToken: forgotTgToken,
          mobile: forgotMobile,
          email: forgotEmail,
        });
        if (!isCancelled && res?.ready && res?.phoneVerified && res?.otp) {
          setForgotTgOtpCode(String(res.otp).trim());
          clearFieldError("forgotTgOtpCode");
          setSuccessMsg(`✅ Telegram mobile verified! Passcode received: ${res.otp}`);
        }
      } catch (_) {}
    };

    // Immediate initial check at 500ms, then every 1800ms (< 2 seconds)
    const initialTimer = setTimeout(checkResetStatus, 500);
    const intervalId = setInterval(checkResetStatus, 1800);

    return () => {
      isCancelled = true;
      clearTimeout(initialTimer);
      clearInterval(intervalId);
    };
  }, [isOpen, tab, forgotTgOtpStep, forgotTgToken, forgotMobile, forgotEmail]);

  // Auto-poll Telegram registration status to auto-populate 6-digit OTP code (< 2s)
  useEffect(() => {
    if (!isOpen || tab !== "signup" || !regTgStep) return;
    let isCancelled = false;

    const checkRegStatus = async () => {
      try {
        const res = await api.pollTelegramRegisterStatus({
          regToken: regTgToken,
          mobile: mobile,
          email: email,
        });
        if (!isCancelled && res?.ready && res?.phoneVerified && res?.otp) {
          const cleanOtp = String(res.otp).trim();
          if (cleanOtp && cleanOtp.length === 6) {
            setRegTgOtpCode(cleanOtp);
            clearFieldError("regTgOtpCode");
            setSuccessMsg(`✅ Mobile verified via Telegram! Passcode auto-filled: ${cleanOtp}`);
            handleSignUpTelegramVerify(null, cleanOtp);
          }
        }
      } catch (_) {}
    };

    // Immediate initial check at 300ms, then snappy 1.5s interval
    const initialTimer = setTimeout(checkRegStatus, 300);
    const intervalId = setInterval(checkRegStatus, 1500);

    return () => {
      isCancelled = true;
      clearTimeout(initialTimer);
      clearInterval(intervalId);
    };
  }, [isOpen, tab, regTgStep, regTgToken, mobile, email]);

  if (!isOpen) return null;

  const isGmail = (str) => {
    if (!str || typeof str !== "string") return false;
    const clean = str.trim().toLowerCase();
    const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    if (!emailRegex.test(clean)) return false;

    const parts = clean.split("@");
    if (parts.length !== 2) return false;
    const domain = parts[1].trim();

    // 1. Prohibited Burner Keywords & Domains (instant client rejection)
    const disposableKeywords = /(?:temp[-_.]?mail|disposable|throwaway|10minute|fake[-_.]?mail|burner|guerrilla|trash[-_.]?mail|yopmail|mailinator|dropmail|inboxkitten|vtmpj|sharklasers|dispostable|mohmal|getnada|emailondeck|generator\.email|disbox|mytemp|speedpost|luxusmail|fakemail)/i;
    if (disposableKeywords.test(domain)) return false;

    // 2. Allowed Trusted Public Mail Providers (instant 0ms approval)
    const trustedProviders = new Set([
      "gmail.com", "googlemail.com",
      "outlook.com", "outlook.in", "hotmail.com", "live.com", "msn.com", "hotmail.co.uk", "hotmail.fr", "live.in",
      "yahoo.com", "yahoo.co.in", "yahoo.in", "ymail.com", "rocketmail.com", "yahoo.co.uk", "yahoo.ca",
      "icloud.com", "me.com", "mac.com",
      "proton.me", "protonmail.com",
      "zoho.com", "zohomail.in", "zoho.in",
      "aol.com", "rediffmail.com", "gmx.com", "gmx.net", "mail.com"
    ]);
    if (trustedProviders.has(domain)) return true;

    // 3. Allowed Academic & University Domains (.edu, .ac.in, .org.in, .res.in, .edu.*, etc.)
    const academicDomainRegex = /(?:\.edu(?:\.[a-z]{2})?|\.ac\.[a-z]{2,}|\.org\.in|\.res\.in|\.ernet\.in|\.gov\.in)$/i;
    if (academicDomainRegex.test(domain)) return true;

    // Allow all other valid non-disposable domains with a dot
    return domain.includes(".");
  };

  // Google Auth Core Processor
  const processGoogleLogin = async (googlePayload) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.googleLogin(googlePayload);
      if (res.isNewUser) {
        const gUser = {
          email: res.googleUser?.email || googlePayload?.email || "",
          name: res.googleUser?.name || googlePayload?.name || "",
          picture: res.googleUser?.picture || res.googleUser?.photoUrl || googlePayload?.picture || "",
          photoUrl: res.googleUser?.photoUrl || res.googleUser?.picture || googlePayload?.picture || "",
          signupToken: res.signupToken || "",
        };
        if (!gUser.picture && googlePayload?.credential) {
          try {
            const base64Url = googlePayload.credential.split(".")[1];
            const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
            const jsonPayload = decodeURIComponent(
              atob(base64)
                .split("")
                .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
                .join("")
            );
            const decoded = JSON.parse(jsonPayload);
            if (decoded?.picture) gUser.picture = decoded.picture;
            if (!gUser.name && decoded?.name) gUser.name = decoded.name;
            if (!gUser.email && decoded?.email) gUser.email = decoded.email;
          } catch (_) {}
        }
        const rawGName = String(gUser.name || "").trim();
        const safeGName = /^(student|guest)?\s*scholar$/i.test(rawGName) ? "" : rawGName;
        setGoogleName(safeGName);
        setGoogleUser({ ...gUser, name: safeGName });
        setIsGoogleOnboarding(true);
        setTab("signin");
        setSuccessMsg("Google account verified! Please enter your mobile number and college to finish registration.");
      } else if (res.user) {
        const authedUser = res.user;
        // Prompt for Passkey if device supports it and user has not enrolled a passkey yet
        if (supportsPasskey && !authedUser.hasPasskey) {
          setPostRegUser(authedUser);
          setShowPostRegPasskeyPrompt(true);
          setTab("signin");
          setIsGoogleOnboarding(false);
          setError(null);
          setFieldErrors({});
          setSuccessMsg(null);
        } else {
          onAuthSuccess(authedUser);
          onClose();
        }
      }
    } catch (err) {
      setError(err.message || "Failed to authenticate with Google.");
    } finally {
      setLoading(false);
    }
  };

  // Ensure GIS script is fully loaded with auto-recovery for ad-blockers / slow networks
  const ensureGoogleScript = (timeoutMs = 7000) => {
    return new Promise((resolve) => {
      if (typeof window !== "undefined" && window.google?.accounts) return resolve(true);
      if (typeof document === "undefined") return resolve(false);

      let script = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
      if (!script) {
        script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }

      const startTime = Date.now();
      let retried = false;

      const checkInterval = setInterval(() => {
        if (typeof window !== "undefined" && window.google?.accounts) {
          clearInterval(checkInterval);
          resolve(true);
          return;
        }

        // If after 2.2s window.google.accounts is still missing, retry with fresh script node
        if (!retried && Date.now() - startTime >= 2200) {
          retried = true;
          try {
            const staleScripts = document.querySelectorAll('script[src*="accounts.google.com/gsi/client"]');
            staleScripts.forEach((s) => s.remove());
          } catch (_) {}
          const fresh = document.createElement("script");
          fresh.src = "https://accounts.google.com/gsi/client?v=" + Date.now();
          fresh.async = true;
          fresh.defer = true;
          document.head.appendChild(fresh);
        }

        if (Date.now() - startTime >= timeoutMs) {
          clearInterval(checkInterval);
          resolve(Boolean(window?.google?.accounts));
        }
      }, 50);

      script.addEventListener(
        "load",
        () => {
          setTimeout(() => {
            if (typeof window !== "undefined" && window.google?.accounts) {
              clearInterval(checkInterval);
              resolve(true);
            }
          }, 30);
        },
        { once: true }
      );

      script.addEventListener(
        "error",
        () => {
          if (!retried) {
            retried = true;
            try {
              script.remove();
            } catch (_) {}
            const fresh = document.createElement("script");
            fresh.src = "https://accounts.google.com/gsi/client";
            fresh.async = true;
            fresh.defer = true;
            document.head.appendChild(fresh);
          }
        },
        { once: true }
      );
    });
  };

  // Google 1-Click Trigger: Directly opens the Google Account Chooser popup
  const handleGoogleSignIn = async () => {
    setError(null);
    setSuccessMsg(null);

    const googleClientId =
      (typeof import.meta !== "undefined" && import.meta.env?.VITE_GOOGLE_CLIENT_ID) ||
      "15016303838-caotog5g4dmemicenukuqsed89mu0ej1.apps.googleusercontent.com";

    if (!googleClientId) {
      return setError(
        "Google Client ID is missing. Please add VITE_GOOGLE_CLIENT_ID in your .env file to enable Google Account selection."
      );
    }

    if (!window.google?.accounts) {
      setLoading(true);
      const ready = await ensureGoogleScript(6000);
      setLoading(false);
      if (!ready || !window.google?.accounts) {
        return setError("Google Identity Services script could not load. If you are using Brave Shields or an ad-blocker, please allow Google scripts, or use Telegram Bot / Email OTP below.");
      }
    }

    try {
      setLoading(true);

      // Preferred GIS OAuth2 Token Client (opens standard popup to choose Google account)
      if (window.google.accounts.oauth2) {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: googleClientId,
          scope: "email profile openid",
          callback: async (tokenResponse) => {
            if (tokenResponse.error) {
              setLoading(false);
              const err = tokenResponse.error_description || tokenResponse.error;
              if (err === "popup_closed_by_user") {
                return setError("Google Sign-In popup was closed before completion.");
              }
              if (err === "access_denied") {
                return setError("Google account access was denied.");
              }
              return setError("Google Sign-In failed: " + err);
            }
            if (tokenResponse.access_token) {
              setLoading(true);
              setSuccessMsg("Verifying Google profile...");
              let gInfo = null;

              // Fast userinfo: Try v1 query-param first (no OPTIONS preflight)
              try {
                const uRes = await fetch(
                  `https://www.googleapis.com/oauth2/v1/userinfo?alt=json&access_token=${encodeURIComponent(tokenResponse.access_token)}`,
                  { signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined }
                );
                if (uRes.ok) {
                  gInfo = await uRes.json();
                }
              } catch (_) {}

              // Fallback to v3 userinfo if needed
              if (!gInfo?.email) {
                try {
                  const uRes2 = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
                    headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
                    signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined,
                  });
                  if (uRes2.ok) {
                    gInfo = await uRes2.json();
                  }
                } catch (_) {}
              }

              await processGoogleLogin({
                accessToken: tokenResponse.access_token,
                email: gInfo?.email || "",
                name: gInfo?.name || gInfo?.given_name || "",
                picture: gInfo?.picture || "",
                sub: gInfo?.sub || "",
                email_verified: gInfo?.email_verified || gInfo?.verified_email || false,
              });
            } else {
              setLoading(false);
              setError("No access token received from Google.");
            }
          },
        });
        tokenClient.requestAccessToken();
        return;
      }

      // GIS ID Token Fallback
      if (window.google.accounts.id) {
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: async (response) => {
            if (response.credential) {
              await processGoogleLogin({ credential: response.credential });
            }
          },
        });
        window.google.accounts.id.prompt((notification) => {
          if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
            setLoading(false);
            setError("Google Account prompt could not be displayed. Please check popup permissions.");
          }
        });
      }
    } catch (err) {
      console.error("[GOOGLE-AUTH] Error:", err);
      setLoading(false);
      setError("Failed to open Google Sign-In: " + err.message);
    }
  };

  // Complete Google Student Profile
  const handleCompleteGoogleProfile = async (e) => {
    e.preventDefault();
    const cleanName = String(googleName || googleUser?.name || "").trim();
    const cleanMobile = googleMobile.trim();
    const cleanCollege = googleCollege.trim();

    if (!cleanName || /^(student|guest)?\s*scholar$/i.test(cleanName)) {
      return setFormError("Full Name is mandatory.", "googleName");
    }
    if (!cleanMobile || cleanMobile.length < 10) {
      return setFormError("Please enter a valid 10-digit mobile number.", "googleMobile");
    }
    if (!cleanCollege) {
      return setFormError("College name is mandatory.", "googleCollege");
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});
    try {
      const res = await api.googleCompleteProfile({
        email: googleUser.email,
        name: cleanName,
        mobile: cleanMobile,
        college: cleanCollege,
        year: googleYear,
        picture: googleUser.picture || googleUser.photoUrl || "",
        photoUrl: googleUser.picture || googleUser.photoUrl || "",
        signupToken: googleUser.signupToken || "",
      });

      const authenticatedUser = res?.user;
      if (authenticatedUser) {
        setIsGoogleOnboarding(false);
        setSuccessMsg("Profile completed! Welcome to Academic Vault.");
        handleRegistrationSuccess(authenticatedUser);
      } else {
        transitionToLoginPage(null, "password", "✅ Profile completed! Please sign in.");
      }
    } catch (err) {
      setFormError(err);
    } finally {
      setLoading(false);
    }
  };

  // 1. Direct Sign In (Email & Password - No OTP)
  const handleSignIn = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    const cleanInput = signInIdentifier.trim().toLowerCase();

    if (cleanInput.includes("@") && !isGmail(cleanInput)) {
      setLoading(false);
      return setFormError("Please enter a valid personal or college email address (disposable/temporary emails are prohibited).", "signInIdentifier");
    }

    try {
      const res = await api.login(signInIdentifier.trim(), signInPassword);
      if (res.user?.hasPasskey) {
        localStorage.setItem("academic_vault_has_passkey", "true");
      }
      onAuthSuccess(res.user);
      onClose();
    } catch (err) {
      if (err.data?.isPurgedDueToInactivity || (err.message && err.message.includes("90 days"))) {
        setPurgedAccountNotice(true);
        setError("Your old account was safely and successfully deleted due to 90 days of inactivity. Please create a new account to continue.");
      } else {
        setPurgedAccountNotice(false);
        setFormError(err);
      }
    } finally {
      setLoading(false);
    }
  };

  // 2. Forgot Password: Step 1 (Request Reset OTP)
  const handleRequestForgotOtp = async (e) => {
    e.preventDefault();
    const cleanEmail = forgotEmail.trim().toLowerCase();

    if (!cleanEmail || !isGmail(cleanEmail)) {
      return setFormError("Please enter your registered email address.", "forgotEmail");
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    try {
      const res = await api.requestForgotPasswordOtp(cleanEmail);
      setForgotOtpStep(true);
      if (res.simulationOtp) {
        setForgotOtpCode(res.simulationOtp);
        setSuccessMsg(`${res.message || "Code dispatched!"} (Auto-Fill Code: ${res.simulationOtp})`);
      } else {
        setSuccessMsg(res.message || "Password recovery OTP code sent to your Gmail.");
      }
    } catch (err) {
      setFormError(err);
    } finally {
      setLoading(false);
    }
  };

  // 2. Forgot Password: Step 2 (Verify OTP & Reset Password)
  const handleVerifyForgotOtp = async (e) => {
    e.preventDefault();
    if (!forgotOtpCode.trim()) {
      return setFormError("Please enter the 6-digit recovery OTP code.", "forgotOtpCode");
    }
    if (!forgotNewPassword || forgotNewPassword.length < 6) {
      return setFormError("New password must be at least 6 characters long.", "forgotNewPassword");
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});

    try {
      const res = await api.verifyForgotPasswordOtp(
        forgotEmail.trim().toLowerCase(),
        forgotOtpCode.trim(),
        forgotNewPassword
      );
      setSuccessMsg(res.message || "Password reset successful! Please sign in with your new password.");
      setTimeout(() => {
        setTab("signin");
        setLoginOtpStep(false);
        setForgotOtpStep(false);
        setSignInIdentifier(forgotEmail);
        setSignInPassword("");
      }, 1500);
    } catch (err) {
      setFormError(err.message || "Failed to verify OTP or update password.", "forgotOtpCode");
    } finally {
      setLoading(false);
    }
  };

  // 2. Forgot Password via Telegram Bot: Step 1 (Verify Mobile & Email, Request Code)
  const handleForgotTelegramInitiate = async (e) => {
    e.preventDefault();
    const cleanMobile = forgotMobile.trim();
    const cleanEmail = forgotEmail.trim().toLowerCase();

    if (!cleanMobile || cleanMobile.length < 10) {
      return setFormError("Valid 10-digit registered Mobile Number is mandatory.", "forgotMobile");
    }
    if (!cleanEmail || !isGmail(cleanEmail)) {
      return setFormError("Valid registered email address is mandatory.", "forgotEmail");
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    try {
      const res = await api.forgotTelegramInitiate({
        mobile: cleanMobile,
        email: cleanEmail,
      });

      setForgotTgToken(res.resetToken);
      setForgotTgBotLink(res.botLink);
      setForgotTgOtpStep(true);
      setForgotTgOtpCode("");
      setSuccessMsg("Mobile and Email verified! Open @fsm_security_otp_bot to view your 6-digit recovery code.");
    } catch (err) {
      setFormError(err);
    } finally {
      setLoading(false);
    }
  };

  // 2. Forgot Password via Telegram Bot: Step 2 (Verify OTP & Reset Password)
  const handleForgotTelegramVerify = async (e) => {
    e.preventDefault();
    if (!forgotTgOtpCode.trim() || forgotTgOtpCode.trim().length < 6) {
      return setFormError("Please enter the 6-digit recovery code from Telegram.", "forgotTgOtpCode");
    }
    if (!forgotNewPassword || forgotNewPassword.length < 6) {
      return setFormError("New password must be at least 6 characters long.", "forgotNewPassword");
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});

    try {
      const res = await api.forgotTelegramVerify({
        resetToken: forgotTgToken,
        mobile: forgotMobile.trim(),
        email: forgotEmail.trim().toLowerCase(),
        otp: forgotTgOtpCode.trim(),
        newPassword: forgotNewPassword,
      });

      setSuccessMsg(res.message || "Password updated successfully! Please sign in with your new password.");
      setTimeout(() => {
        setTab("signin");
        setForgotTgOtpStep(false);
        setSignInIdentifier(forgotEmail);
        setSignInPassword("");
      }, 1500);
    } catch (err) {
      setFormError(err.message || "Failed to reset password.");
    } finally {
      setLoading(false);
    }
  };

  // 3. Student Sign Up (Option 2: Telegram Bot Verification) - Step 1: Initiate
  const handleSignUpTelegramInitiate = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccessMsg(null);

    if (!name.trim()) {
      setLoading(false);
      return setFormError("Full Name is mandatory.", "name");
    }
    if (!mobile.trim() || mobile.trim().length < 10) {
      setLoading(false);
      return setFormError("Valid 10-digit Mobile Number is mandatory.", "mobile");
    }
    if (!email.trim() || !isGmail(email)) {
      setLoading(false);
      return setFormError("Please enter a valid academic or personal email address (disposable emails prohibited).", "email");
    }
    if (!college.trim()) {
      setLoading(false);
      return setFormError("College Name is mandatory.", "college");
    }
    if (!signUpPassword || signUpPassword.length < 6) {
      setLoading(false);
      return setFormError("Password must be at least 6 characters.", "signUpPassword");
    }

    try {
      const res = await api.registerTelegramInitiate({
        name: name.trim(),
        mobile: mobile.trim(),
        email: email.trim().toLowerCase(),
        college: college.trim(),
        year: year.trim(),
        password: signUpPassword,
      });

      setRegTgToken(res.regToken);
      setRegTgBotLink(res.botLink);
      setRegTgStep(true);
      setRegTgOtpCode("");
      setSuccessMsg("Registration session ready! Open @fsm_security_otp_bot and tap [ 📲 Verify & Share My Telegram Number ] to get your 6-digit passcode.");
    } catch (err) {
      setFormError(err);
    } finally {
      setLoading(false);
    }
  };

  // 3. Student Sign Up (Option 2: Telegram Bot Verification) - Step 2: Verify & Create
  const handleSignUpTelegramVerify = async (e, directOtp = null) => {
    if (e && e.preventDefault) e.preventDefault();
    const cleanOtp = String(directOtp || regTgOtpCode || "").trim();
    if (!cleanOtp || cleanOtp.length < 6) {
      return setFormError("Please enter the 6-digit verification code from Telegram.", "regTgOtpCode");
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});

    try {
      const res = await api.registerTelegramVerify({
        regToken: regTgToken,
        mobile: mobile.trim(),
        email: email.trim().toLowerCase(),
        otp: cleanOtp,
        password: signUpPassword,
        name: name.trim(),
        college: college.trim(),
        year: year.trim(),
      });
      const authenticatedUser = res?.user;
      // Automatic close OTP step
      setRegTgStep(false);
      setRegTgOtpCode("");
      if (authenticatedUser) {
        setSuccessMsg("Account verified & created successfully!");
        try {
          const url = new URL(window.location.href);
          if (url.searchParams.has("auth")) {
            url.searchParams.delete("auth");
            window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ""));
          }
        } catch (_) {}
        handleRegistrationSuccess(authenticatedUser);
      } else {
        transitionToLoginPage(null, "password", "✅ Account created successfully! Please sign in with your credentials.");
      }
    } catch (err) {
      setFormError(err, "regTgOtpCode");
    } finally {
      setLoading(false);
    }
  };


  // 3. Student Sign Up - Step 1: Request OTP (Option 3: Email OTP)
  const handleRequestSignUpOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    if (!name.trim()) {
      setLoading(false);
      return setFormError("Full Name is mandatory.", "name");
    }
    if (!mobile.trim() || mobile.trim().length < 10) {
      setLoading(false);
      return setFormError("Valid 10-digit Mobile Number is mandatory.", "mobile");
    }
    if (!email.trim() || !isGmail(email)) {
      setLoading(false);
      return setFormError("Please enter a valid personal or college email address (disposable/temporary emails are prohibited).", "email");
    }
    if (!college.trim()) {
      setLoading(false);
      return setFormError("College Name is mandatory.", "college");
    }
    if (!signUpPassword || signUpPassword.length < 6) {
      setLoading(false);
      return setFormError("Password must be at least 6 characters.", "signUpPassword");
    }

    try {
      const res = await api.requestRegisterOtp({
        name: name.trim(),
        mobile: mobile.trim(),
        email: email.trim().toLowerCase(),
        college: college.trim(),
        year: year.trim(),
        password: signUpPassword,
      });

      setSignUpOtpStep(true);
      if (res.simulationOtp) {
        setSignUpOtpCode(res.simulationOtp);
        setSuccessMsg(`${res.message || "Code dispatched!"} (Auto-Fill Code: ${res.simulationOtp})`);
      } else {
        setSuccessMsg(res.message || "Verification code sent to your Gmail.");
      }
    } catch (err) {
      setFormError(err);
    } finally {
      setLoading(false);
    }
  };

  // 3. Student Sign Up - Step 2: Verify OTP & Create Account
  const handleVerifySignUpOtp = async (e, directOtp = null) => {
    if (e && e.preventDefault) e.preventDefault();
    const cleanOtp = String(directOtp || signUpOtpCode || "").trim();
    if (!cleanOtp || cleanOtp.length < 6) {
      return setFormError("Please enter the 6-digit verification OTP code.", "signUpOtpCode");
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});

    try {
      const res = await api.verifyRegisterOtp(email.trim().toLowerCase(), cleanOtp);
      const authenticatedUser = res?.user;
      // Automatic close OTP step
      setSignUpOtpStep(false);
      setSignUpOtpCode("");
      if (authenticatedUser) {
        setSuccessMsg("Account verified & created successfully!");
        try {
          const url = new URL(window.location.href);
          if (url.searchParams.has("auth")) {
            url.searchParams.delete("auth");
            window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ""));
          }
        } catch (_) {}
        handleRegistrationSuccess(authenticatedUser);
      } else {
        transitionToLoginPage(null, "password", "✅ Account created successfully! Please sign in with your credentials.");
      }
    } catch (err) {
      setFormError(err, "signUpOtpCode");
    } finally {
      setLoading(false);
    }
  };

  // 3. Student Sign Up - Resend OTP
  const handleResendSignUpOtp = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.requestRegisterOtp({
        name: name.trim(),
        mobile: mobile.trim(),
        email: email.trim().toLowerCase(),
        college: college.trim(),
        year: year.trim(),
        password: signUpPassword,
      });
      if (res.simulationOtp) {
        setSignUpOtpCode(res.simulationOtp);
        setSuccessMsg(`${res.message || "New code generated!"} (Auto-Fill Code: ${res.simulationOtp})`);
      } else {
        setSuccessMsg(res.message || "New OTP dispatched to your Gmail.");
      }
    } catch (err) {
      setError(err.message || "Failed to resend registration OTP.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="modal-overlay auth-modal-overlay"
      onClick={() => {
        if (showPostRegPasskeyPrompt) {
          handlePostRegSkipPasskey();
          return;
        }
        // Prevent accidental closing when user is awaiting OTP!
        if (regTgStep || forgotTgOtpStep || signUpOtpStep || loginOtpStep) return;
        onClose();
      }}
    >
      <div
        className="modal-content auth-3d-scene"
        style={{ maxWidth: "380px", width: "100%", padding: 0, background: "transparent", border: "none", boxShadow: "none", overflow: "visible", maxHeight: "none" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="auth-3d-tilt">
          {showPostRegPasskeyPrompt && postRegUser ? (
            <div className="auth-card-face auth-card-front face-active" style={{ minHeight: "auto" }}>
              {/* Passcard Header */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px", paddingBottom: "10px", borderBottom: "1px solid #e2e8f0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
                  <FsmHexLogo size={34} />
                  <div>
                    <div style={{ fontSize: "0.66rem", fontWeight: 800, letterSpacing: "0.06em", color: "#0284c7", textTransform: "uppercase" }}>
                      Biometric Security
                    </div>
                    <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "#1e293b" }}>
                      1-Click Passkey Setup
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    className="modal-close-btn"
                    onClick={handlePostRegSkipPasskey}
                    type="button"
                    title="Skip and continue to dashboard"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Error Alert Box */}
              {error && (
                <div
                  className="auth-error-banner"
                  style={{
                    background: "#fef2f2",
                    border: "1.5px solid #ef4444",
                    color: "#b91c1c",
                    padding: "10px 12px",
                    borderRadius: "10px",
                    marginBottom: "12px",
                    fontSize: "0.82rem",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "8px",
                  }}
                >
                  <AlertCircle size={16} style={{ color: "#ef4444", flexShrink: 0, marginTop: "2px" }} />
                  <div style={{ flex: 1, lineHeight: "1.4" }}>{error}</div>
                </div>
              )}

              {/* Success Alert Box */}
              {successMsg && (
                <div
                  className="auth-success-banner"
                  style={{
                    background: "#ecfdf5",
                    border: "1.5px solid #10b981",
                    color: "#065f46",
                    padding: "10px 12px",
                    borderRadius: "10px",
                    marginBottom: "12px",
                    fontSize: "0.82rem",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* Passkey UI Content */}
              <div style={{ textAlign: "center", padding: "6px 2px" }}>
                <div
                  style={{
                    width: "64px",
                    height: "64px",
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, rgba(2, 132, 199, 0.15), rgba(99, 102, 241, 0.18))",
                    border: "2px solid rgba(2, 132, 199, 0.4)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    margin: "0 auto 14px auto",
                    boxShadow: "0 0 20px rgba(2, 132, 199, 0.2)",
                  }}
                >
                  <Fingerprint size={34} color="#0284c7" />
                </div>

                <h3 style={{ fontSize: "1.15rem", fontWeight: 800, color: "#0f172a", marginBottom: "6px" }}>
                  Enable 1-Click Biometric Login?
                </h3>
                <p style={{ fontSize: "0.82rem", color: "#64748b", lineHeight: 1.5, marginBottom: "16px" }}>
                  Would you like to activate a <strong>Passkey</strong> on this device? Next time, sign in instantly using <strong>Fingerprint</strong>, <strong>Face ID</strong>, or <strong>Windows Hello</strong> without typing any password!
                </p>

                <div
                  style={{
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: "10px",
                    padding: "12px 14px",
                    textAlign: "left",
                    marginBottom: "18px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    fontSize: "0.78rem",
                    color: "#334155",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#0284c7" }}>
                    <Sparkles size={15} style={{ flexShrink: 0 }} />
                    <span><strong>0-Second Sign In:</strong> Tap your sensor & enter immediately</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#059669" }}>
                    <ShieldCheck size={15} style={{ flexShrink: 0 }} />
                    <span><strong>Hardware Security:</strong> Stored safely inside your device chip</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#6366f1" }}>
                    <KeyRound size={15} style={{ flexShrink: 0 }} />
                    <span><strong>Password Optional:</strong> Password login remains available anytime</span>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handlePostRegEnablePasskey}
                    disabled={regPasskeyLoading}
                    style={{
                      width: "100%",
                      justifyContent: "center",
                      padding: "12px",
                      background: "linear-gradient(135deg, #0284c7, #2563eb)",
                      boxShadow: "0 4px 14px rgba(2, 132, 199, 0.35)",
                      fontSize: "0.88rem",
                      fontWeight: 750,
                      cursor: "pointer",
                    }}
                  >
                    {regPasskeyLoading ? (
                      <>
                        <div className="spinner"></div>
                        <span>Waiting for Face / Fingerprint / Screen Lock...</span>
                      </>
                    ) : (
                      <>
                        <Fingerprint size={18} />
                        <span>⚡ Enable Face / Fingerprint / Screen Lock</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handlePostRegSkipPasskey}
                    disabled={regPasskeyLoading}
                    style={{
                      width: "100%",
                      padding: "10px",
                      background: "#ffffff",
                      border: "1.5px solid #cbd5e1",
                      borderRadius: "10px",
                      color: "#475569",
                      fontSize: "0.82rem",
                      fontWeight: 650,
                      cursor: "pointer",
                      transition: "all 0.18s ease",
                    }}
                  >
                    Skip for Now &amp; Continue
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className={`auth-3d-flipper ${tab === "signup" && !isGoogleOnboarding && !showPostRegPasskeyPrompt ? "is-flipped" : ""}`}>

            {/* =================================================================
                FRONT FACE (Sign In, Recovery, Google Onboarding, Passkey Setup)
                ================================================================= */}
            <div className={`auth-card-face auth-card-front ${(tab !== "signup" || isGoogleOnboarding || showPostRegPasskeyPrompt) ? "face-active" : "face-hidden"}`}>
              {/* Passcard Front Header */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px", paddingBottom: "10px", borderBottom: "1px solid #e2e8f0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
                  <FsmHexLogo size={34} />
                  <div>
                    <div style={{ fontSize: "0.66rem", fontWeight: 800, letterSpacing: "0.06em", color: "#2563eb", textTransform: "uppercase" }}>
                      Free Study Material Passcard
                    </div>
                    <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "#1e293b" }}>
                      Academic Vault
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    className="modal-close-btn"
                    onClick={() => {
                      if (showPostRegPasskeyPrompt) handlePostRegSkipPasskey();
                      else onClose();
                    }}
                    type="button"
                    title="Close"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Capsule Navigation Tabs on Front Face */}
              {!isMaintenanceMode && !showPostRegPasskeyPrompt && (
                <div className="auth-capsule-tabs">
                  <button
                    className={`auth-capsule-tab ${tab === "signin" ? "active" : ""}`}
                    onClick={() => {
                      resetAllFormFields();
                      setTab("signin");
                    }}
                    type="button"
                  >
                    <LogIn size={14} />
                    <span>Sign In</span>
                  </button>
                  <button
                    className={`auth-capsule-tab ${tab === "signup" ? "active" : ""}`}
                    onClick={() => {
                      resetAllFormFields();
                      setTab("signup");
                    }}
                    type="button"
                  >
                    <UserPlus size={14} />
                    <span>Student Sign Up</span>
                  </button>
                  {tab === "forgot" && (
                    <button
                      className="auth-capsule-tab active"
                      style={{ background: "#ede9fe", color: "#6d28d9" }}
                      type="button"
                    >
                      <KeyRound size={14} />
                      <span>Recovery</span>
                    </button>
                  )}
                </div>
              )}

        {/* Inactive Account Purged Notice Box */}
        {purgedAccountNotice && (
          <div
            style={{
              background: "rgba(239, 68, 68, 0.12)",
              border: "1px solid rgba(239, 68, 68, 0.4)",
              borderRadius: "var(--radius-md)",
              padding: "14px 16px",
              marginBottom: "16px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: "10px" }}>
              <span style={{ fontSize: "1.3rem" }}>🛡️</span>
              <div>
                <div style={{ fontSize: "0.88rem", fontWeight: 700, color: "#f87171" }}>
                  Account Safely Deleted (90 Days Inactivity)
                </div>
                <div style={{ fontSize: "0.8rem", color: "#fca5a5", marginTop: "4px", lineHeight: "1.45" }}>
                  Your old account was safely and successfully deleted due to 90 days of inactivity. Any study notes you uploaded remain preserved for students. Please create a new account to continue.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                resetAllFormFields();
                setTab("signup");
              }}
              className="btn-primary"
              style={{
                fontSize: "0.82rem",
                padding: "8px 16px",
                alignSelf: "flex-start",
                background: "linear-gradient(135deg, #ef4444, #f97316)",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span>✨ Create New Account</span>
            </button>
          </div>
        )}

        {/* Regular Error Alert Box - Shown only when no specific field holds the error */}
        {error && !purgedAccountNotice && Object.keys(fieldErrors).length === 0 && (
          <div
            id="auth-top-error-banner"
            className={`auth-error-banner ${error.toLowerCase().includes("blocked") ? "blocked" : ""}`}
            style={{
              background: error.toLowerCase().includes("blocked")
                ? "linear-gradient(135deg, rgba(239, 68, 68, 0.22), rgba(15, 23, 42, 0.95))"
                : "rgba(244, 63, 94, 0.12)",
              border: error.toLowerCase().includes("blocked")
                ? "1.5px solid #ef4444"
                : "1px solid rgba(244, 63, 94, 0.35)",
              color: error.toLowerCase().includes("blocked") ? "#fca5a5" : "#f43f5e",
              padding: "12px 14px",
              borderRadius: "var(--radius-md)",
              marginBottom: "14px",
              fontSize: "0.85rem",
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
              boxShadow: error.toLowerCase().includes("blocked") ? "0 4px 20px rgba(239, 68, 68, 0.25)" : "none",
            }}
          >
            <AlertCircle size={18} style={{ color: "#ef4444", flexShrink: 0, marginTop: "2px" }} />
            <div style={{ flex: 1 }}>
              <div className="auth-error-title" style={{ fontWeight: 800, color: "#f87171", marginBottom: "3px" }}>
                {error.toLowerCase().includes("blocked") ? "🚫 Account Blocked by Administrator" : "Authentication Alert"}
              </div>
              <div className="auth-error-message" style={{ lineHeight: "1.45" }}>{error}</div>
              {error.toLowerCase().includes("google") && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "10px" }}>
                  <button
                    type="button"
                    className="auth-error-retry"
                    onClick={() => {
                      setError(null);
                      handleGoogleSignIn();
                    }}
                    style={{
                      background: "rgba(255, 255, 255, 0.15)",
                      border: "1px solid rgba(255, 255, 255, 0.3)",
                      color: "#ffffff",
                      padding: "5px 12px",
                      borderRadius: "6px",
                      fontSize: "0.78rem",
                      fontWeight: 600,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <RefreshCw size={12} />
                    <span>Retry Google Sign-In</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              style={{
                background: "none",
                border: "none",
                color: "var(--text-dim)",
                cursor: "pointer",
                padding: "2px",
                display: "flex",
                alignItems: "center",
                opacity: 0.8,
              }}
              title="Dismiss alert"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Success Alert Box */}
        {successMsg && (
          <div
            style={{
              background: "rgba(16, 185, 129, 0.12)",
              border: "1px solid rgba(16, 185, 129, 0.35)",
              color: "#10b981",
              padding: "10px 14px",
              borderRadius: "var(--radius-md)",
              marginBottom: "14px",
              fontSize: "0.82rem",
              display: "flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <span>{successMsg}</span>
          </div>
        )}

        {/* ================= GOOGLE ONBOARDING SCREEN ================= */}
        {!showPostRegPasskeyPrompt && isGoogleOnboarding && (
          <div style={{ animation: "fadeIn 0.25s ease" }}>
            <div style={{ textAlign: "center", marginBottom: "18px" }}>
              <div style={{ width: "48px", height: "48px", borderRadius: "50%", background: "rgba(66, 133, 244, 0.15)", display: "inline-flex", alignItems: "center", justifyContent: "center", margin: "0 auto 8px" }}>
                <GoogleIcon />
              </div>
              <h3 style={{ margin: "0 0 4px", color: "#fff", fontSize: "1.15rem", fontWeight: 700 }}>
                Complete Student Profile
              </h3>
              <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--text-dim)" }}>
                Welcome, <strong>{googleUser?.name || "Student"}</strong>! Please provide your phone &amp; college details to activate your student account.
              </p>
            </div>

            <form onSubmit={handleCompleteGoogleProfile} autoComplete="off">
              <div style={{ display: "flex", alignItems: "center", gap: "12px", background: "rgba(66, 133, 244, 0.08)", border: "1px solid rgba(66, 133, 244, 0.25)", borderRadius: "var(--radius-md)", padding: "12px 14px", marginBottom: "16px" }}>
                {googleUser?.picture ? (
                  <img src={googleUser.picture} alt="Google Avatar" style={{ width: "38px", height: "38px", borderRadius: "50%", objectFit: "cover", flexShrink: 0 }} />
                ) : (
                  <div style={{ width: "38px", height: "38px", borderRadius: "50%", background: "#4285f4", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 700, fontSize: "0.95rem", flexShrink: 0 }}>
                    {googleUser?.name ? googleUser.name[0] : "S"}
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="google-user-summary-name" style={{ fontWeight: 700, color: "#fff", fontSize: "0.92rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {googleUser?.name || "Verified Student"}
                  </div>
                  <div style={{ fontSize: "0.78rem", color: "var(--text-dim)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {googleUser?.email}
                  </div>
                </div>
                <span style={{ fontSize: "0.68rem", background: "rgba(16, 185, 129, 0.2)", color: "#10b981", padding: "2px 8px", borderRadius: "10px", fontWeight: 700, flexShrink: 0 }}>
                  ✓ VERIFIED
                </span>
              </div>

              <div className="form-group" id="field-group-googleName">
                <label className="form-label">Full Name *</label>
                <FieldNotice fieldKey="googleName" />
                <input
                  id="input-googleName"
                  type="text"
                  className="form-input"
                  style={fieldErrors.googleName ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                  placeholder="Enter your full name"
                  value={googleName}
                  onChange={(e) => {
                    setGoogleName(e.target.value);
                    clearFieldError("googleName");
                  }}
                  required
                />
              </div>

              <div className="form-group" id="field-group-googleMobile">
                <label className="form-label">Mobile Number * (10 Digits)</label>
                <FieldNotice fieldKey="googleMobile" />
                <input
                  id="input-googleMobile"
                  type="tel"
                  className="form-input"
                  style={fieldErrors.googleMobile ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                  placeholder="Enter 10-digit mobile number"
                  value={googleMobile}
                  onChange={(e) => {
                    setGoogleMobile(e.target.value.replace(/\D/g, "").slice(0, 10));
                    clearFieldError("googleMobile");
                  }}
                  maxLength={10}
                  autoFocus
                  required
                />
              </div>

              <div className="form-group" id="field-group-googleCollege">
                <label className="form-label">College Name *</label>
                <FieldNotice fieldKey="googleCollege" />
                <input
                  id="input-googleCollege"
                  type="text"
                  className="form-input"
                  style={fieldErrors.googleCollege ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                  placeholder="e.g. College name"
                  value={googleCollege}
                  onChange={(e) => {
                    setGoogleCollege(e.target.value);
                    clearFieldError("googleCollege");
                  }}
                  required
                />
              </div>

              <div className="form-group" id="field-group-googleYear">
                <label className="form-label">Academic Year</label>
                <FieldNotice fieldKey="googleYear" />
                <select
                  id="input-googleYear"
                  className="form-select"
                  style={fieldErrors.googleYear ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                  value={googleYear}
                  onChange={(e) => {
                    setGoogleYear(e.target.value);
                    clearFieldError("googleYear");
                  }}
                >
                  <option value="1st Year">1st Year</option>
                  <option value="2nd Year">2nd Year</option>
                  <option value="3rd Year">3rd Year</option>
                  <option value="4th Year">4th Year</option>
                  <option value="Post Graduate">Post Graduate / M.Tech</option>
                  <option value="Faculty / Other">Faculty / Other</option>
                </select>
              </div>

              <button
                type="submit"
                className="btn-primary"
                disabled={loading || !googleName.trim() || googleMobile.length < 10 || !googleCollege.trim()}
                style={{ width: "100%", justifyContent: "center", marginTop: "16px", background: "linear-gradient(135deg, #4285f4, #06b6d4)" }}
              >
                {loading ? (
                  <>
                    <div className="spinner"></div>
                    <span>Activating Account...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    <span>Complete Registration &amp; Access Vault</span>
                  </>
                )}
              </button>

              <div style={{ textAlign: "center", marginTop: "14px" }}>
                <button
                  type="button"
                  onClick={() => {
                    resetAllFormFields();
                    setTab("signin");
                  }}
                  style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", fontSize: "0.8rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                >
                  <ArrowLeft size={13} />
                  <span>Back to Sign In</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ================= TAB 1: SIGN IN ================= */}
        {!showPostRegPasskeyPrompt && tab === "signin" && !isGoogleOnboarding && (
          <div>
            {loginViewMode === "passkey" ? (
              /* --- PASSKEY FIRST VIEW (If user setup passkey) --- */
              <div>
                <button
                  type="button"
                  className="btn-google-auth"
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "10px",
                    padding: "11px 16px",
                    background: "#ffffff",
                    color: "#1f2937",
                    border: "1px solid #e5e7eb",
                    borderRadius: "var(--radius-md)",
                    fontSize: "0.9rem",
                    fontWeight: 600,
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.12)",
                    marginBottom: "14px",
                  }}
                >
                  <GoogleIcon />
                  <span>Continue with Google</span>
                </button>

                <div style={{ display: "flex", alignItems: "center", margin: "14px 0", gap: "10px" }}>
                  <div style={{ flex: 1, height: "1px", background: "rgba(255, 255, 255, 0.1)" }} />
                  <span style={{ fontSize: "0.74rem", color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                    or fast biometric passkey
                  </span>
                  <div style={{ flex: 1, height: "1px", background: "rgba(255, 255, 255, 0.1)" }} />
                </div>

                {/* Hero Biometric Card */}
                <div
                  style={{
                    background: "linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)",
                    border: "1.5px solid #bfdbfe",
                    borderRadius: "16px",
                    padding: "20px 16px",
                    textAlign: "center",
                    marginBottom: "14px",
                    position: "relative",
                    overflow: "hidden",
                    boxShadow: "0 4px 16px -4px rgba(37, 99, 235, 0.12)",
                  }}
                >
                  <div className="auth-laser-beam"></div>
                  <div
                    style={{
                      width: "56px",
                      height: "56px",
                      borderRadius: "50%",
                      background: "linear-gradient(135deg, #2563eb, #4f46e5)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      margin: "0 auto 12px auto",
                      boxShadow: "0 4px 14px rgba(37, 99, 235, 0.28)",
                    }}
                  >
                    <Fingerprint size={30} color="#ffffff" />
                  </div>

                  <h4 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#0f172a", marginBottom: "6px" }}>
                    Biometric Passkey Sign In
                  </h4>
                  <p style={{ fontSize: "0.82rem", color: "#64748b", marginBottom: "18px", lineHeight: 1.5, maxWidth: "340px", margin: "0 auto 18px", fontWeight: 500 }}>
                    Touch your fingerprint sensor, look at Face ID, or use Windows Hello PIN to sign in securely.
                  </p>

                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handlePasskeySignIn}
                    disabled={loading || passkeyLoading}
                    style={{
                      width: "100%",
                      justifyContent: "center",
                      padding: "13px 18px",
                      borderRadius: "12px",
                      background: "linear-gradient(135deg, #0284c7 0%, #6366f1 100%)",
                      boxShadow: "0 6px 22px rgba(2, 132, 199, 0.4)",
                      fontSize: "0.92rem",
                      fontWeight: 800,
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                    }}
                  >
                    {passkeyLoading ? (
                      <>
                        <div className="spinner"></div>
                        <span>Verifying Face / Fingerprint / Lock...</span>
                      </>
                    ) : (
                      <>
                        <Fingerprint size={20} />
                        <span>Unlock with Face / Fingerprint / Screen Lock</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Option to toggle to Password mode */}
                <button
                  type="button"
                  className="passkey-password-switch"
                  onClick={() => {
                    setLoginViewMode("password");
                    localStorage.setItem("academic_vault_login_pref", "password");
                  }}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px",
                    background: "rgba(255, 255, 255, 0.04)",
                    border: "1px solid rgba(255, 255, 255, 0.12)",
                    borderRadius: "8px",
                    color: "var(--text-secondary)",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    padding: "10px 14px",
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                    marginBottom: "12px",
                  }}
                  onMouseEnter={(e) => (e.target.style.background = "rgba(255, 255, 255, 0.08)")}
                  onMouseLeave={(e) => (e.target.style.background = "rgba(255, 255, 255, 0.04)")}
                >
                  <KeyRound size={15} color="var(--accent-cyan)" />
                  <span>🔑 Or Sign In with Password instead</span>
                </button>
              </div>
            ) : (
              /* --- PASSWORD FIRST VIEW --- */
              <div>
                {/* Premium Centered Passkey & Biometric Gateway */}
                {supportsPasskey && (
                  <button
                    type="button"
                    className="passkey-signin-button"
                    onClick={handlePasskeySignIn}
                    disabled={loading || passkeyLoading}
                    style={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "flex-start",
                      gap: "14px",
                      padding: "10px 14px",
                      borderRadius: "14px",
                      cursor: "pointer",
                      marginBottom: "10px",
                      position: "relative",
                      overflow: "hidden",
                    }}
                  >
                    <div className="auth-laser-beam"></div>
                    <div
                      style={{
                        width: "36px",
                        height: "36px",
                        borderRadius: "10px",
                        background: "linear-gradient(135deg, #2563eb, #4f46e5)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        boxShadow: "0 2px 8px rgba(37, 99, 235, 0.28)",
                      }}
                    >
                      <Fingerprint size={20} color="#ffffff" />
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", textAlign: "left" }}>
                      <span style={{ fontSize: "0.88rem", fontWeight: 800, color: "#0f172a", letterSpacing: "0.2px" }}>
                        {passkeyLoading ? "Verifying Face / Fingerprint / Lock..." : "One-Touch Device Lock Sign In"}
                      </span>
                      <span style={{ fontSize: "0.72rem", color: "#64748b", marginTop: "1px", fontWeight: 600 }}>
                        Face Unlock / Fingerprint / Mobile Screen Lock
                      </span>
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  className="btn-google-auth"
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "10px",
                    padding: "9px 14px",
                    background: "#ffffff",
                    color: "#1f2937",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "10px",
                    fontSize: "0.86rem",
                    fontWeight: 600,
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                    boxShadow: "0 1px 4px rgba(15,23,42,0.06)",
                    marginBottom: "10px",
                  }}
                >
                  <GoogleIcon />
                  <span>Continue with Google</span>
                </button>

                <div style={{ display: "flex", alignItems: "center", margin: "10px 0", gap: "10px" }}>
                  <div style={{ flex: 1, height: "1px", background: "#e2e8f0" }} />
                  <span style={{ fontSize: "0.72rem", color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 700 }}>
                    or sign in with password
                  </span>
                  <div style={{ flex: 1, height: "1px", background: "#e2e8f0" }} />
                </div>

                <form onSubmit={handleSignIn} autoComplete="off">
                  {isMaintenanceMode && (
                    <div
                      style={{
                        padding: "10px 14px",
                        marginBottom: "16px",
                        borderRadius: "8px",
                        background: "rgba(234, 179, 8, 0.12)",
                        border: "1px solid rgba(234, 179, 8, 0.3)",
                        color: "#fde047",
                        fontSize: "0.82rem",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "10px",
                        lineHeight: "1.4",
                      }}
                    >
                      <AlertCircle size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
                      <div>
                        <strong>Server Maintenance Mode Active:</strong> Student sign-in, account creation, and password recovery are currently paused. Only platform administrators may log in.
                      </div>
                    </div>
                  )}
            <div className="form-group" id="field-group-signInIdentifier">
              <label className="form-label">Gmail Address or Admin Alias *</label>
              <FieldNotice fieldKey="signInIdentifier" />
              <input
                id="input-signInIdentifier"
                type="text"
                className="form-input"
                style={fieldErrors.signInIdentifier ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                placeholder="student@example.com or admin"
                value={signInIdentifier}
                onChange={(e) => {
                  setSignInIdentifier(e.target.value);
                  clearFieldError("signInIdentifier");
                }}
                autoFocus
                required
              />
              <span style={{ fontSize: "0.72rem", color: "var(--text-dim)", marginTop: "3px" }}>
                Enter your registered email address (or admin alias).
              </span>
            </div>

            <div className="form-group" id="field-group-signInPassword">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <label className="form-label">Password *</label>
                {!isMaintenanceMode && (
                  <span
                    className="auth-light-link"
                    style={{ fontSize: "0.74rem", color: "var(--accent-cyan)", cursor: "pointer", fontWeight: 600 }}
                    onClick={() => {
                      resetAllFormFields();
                      setTab("forgot");
                    }}
                  >
                    Forgot password?
                  </span>
                )}
              </div>
              <FieldNotice fieldKey="signInPassword" />
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <input
                  id="input-signInPassword"
                  type={showSignInPassword ? "text" : "password"}
                  className="form-input"
                  style={{
                    width: "100%",
                    paddingRight: "42px",
                    borderColor: fieldErrors.signInPassword ? "#f43f5e" : undefined,
                    boxShadow: fieldErrors.signInPassword ? "0 0 0 1px #f43f5e" : undefined,
                  }}
                  placeholder="Enter your password"
                  value={signInPassword}
                  onChange={(e) => {
                    setSignInPassword(e.target.value);
                    clearFieldError("signInPassword");
                  }}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowSignInPassword(!showSignInPassword)}
                  title={showSignInPassword ? "Hide password" : "Show password"}
                  style={{
                    position: "absolute",
                    right: "12px",
                    background: "none",
                    border: "none",
                    padding: "4px",
                    color: showSignInPassword ? "#38bdf8" : "var(--text-dim)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "color 0.2s ease",
                  }}
                  tabIndex={-1}
                >
                  {showSignInPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {/* Mobile-Optimized Instant Visibility Error Banner (Directly Above Action Button) */}
            {error && (
              <div
                id="auth-bottom-error-banner"
                className={`auth-error-banner ${error.toLowerCase().includes("blocked") ? "blocked" : ""}`}
                style={{
                  background: error.toLowerCase().includes("blocked")
                    ? "linear-gradient(135deg, rgba(239, 68, 68, 0.22), rgba(15, 23, 42, 0.95))"
                    : "rgba(244, 63, 94, 0.15)",
                  border: error.toLowerCase().includes("blocked")
                    ? "1.5px solid #ef4444"
                    : "1px solid rgba(244, 63, 94, 0.4)",
                  color: error.toLowerCase().includes("blocked") ? "#fca5a5" : "#f43f5e",
                  padding: "12px 14px",
                  borderRadius: "10px",
                  marginTop: "14px",
                  marginBottom: "4px",
                  fontSize: "0.85rem",
                  lineHeight: "1.45",
                  boxShadow: error.toLowerCase().includes("blocked") ? "0 4px 20px rgba(239, 68, 68, 0.35)" : "none",
                  animation: "fsmSlideIn 0.25s ease",
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", gap: "10px" }}>
                  <AlertCircle size={18} style={{ color: "#ef4444", flexShrink: 0, marginTop: "2px" }} />
                  <div style={{ flex: 1 }}>
                    <div className="auth-error-title" style={{ fontWeight: 800, color: "#f87171", marginBottom: "3px" }}>
                      {error.toLowerCase().includes("blocked") ? "🚫 Account Blocked by Administrator" : "Authentication Alert"}
                    </div>
                    <div className="auth-error-message" style={{ fontSize: "0.83rem", color: "#fef2f2" }}>{error}</div>
                    {error.toLowerCase().includes("google") && (
                      <div style={{ marginTop: "8px" }}>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            handleGoogleSignIn();
                          }}
                          style={{
                            background: "#ffffff",
                            color: "#0f172a",
                            border: "none",
                            padding: "6px 12px",
                            borderRadius: "6px",
                            fontSize: "0.8rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                          }}
                        >
                          Continue with Google ↗
                        </button>
                      </div>
                    )}
                    {(error.toLowerCase().includes("incorrect password") || error.toLowerCase().includes("forgot password")) && (
                      <div style={{ marginTop: "6px" }}>
                        <span
                          onClick={() => {
                            const em = signInIdentifier.trim();
                            resetAllFormFields();
                            setTab("forgot");
                            if (em.includes("@")) setForgotEmail(em);
                          }}
                          className="auth-light-link"
                          style={{
                            color: "#38bdf8",
                            fontSize: "0.8rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            textDecoration: "underline",
                          }}
                        >
                          Reset your password here ↗
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              className="btn-primary"
              disabled={loading}
              style={{ width: "100%", justifyContent: "center", marginTop: "12px" }}
            >
              {loading ? (
                <>
                  <div className="spinner"></div>
                  <span>Signing In...</span>
                </>
              ) : (
                <>
                  <LogIn size={16} />
                  <span>Sign In to Academic Vault</span>
                </>
              )}
            </button>

            <div style={{ textAlign: "center", fontSize: "0.68rem", color: "#94a3b8", marginTop: "8px", fontWeight: 500 }}>
              🔒 Inactive student accounts (90+ days) are safely purged.
            </div>
          </form>
        </div>
            )}
          </div>
        )}

        {/* ================= TAB 2: FORGOT PASSWORD ================= */}
        {tab === "forgot" && (
          <div>
            {/* Forgot Password Method Selector: 1. Telegram Bot (Default) | 2. Email OTP */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "16px" }}>
              <button
                type="button"
                className={`auth-method-tab ${forgotMode === "telebot" ? "active" : ""}`}
                onClick={() => {
                  if (forgotMode !== "telebot") {
                    resetForgotFields();
                    setForgotMode("telebot");
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  padding: "9px 12px",
                  borderRadius: "8px",
                  border: forgotMode === "telebot" ? "1.5px solid #38bdf8" : "1px solid rgba(255, 255, 255, 0.1)",
                  background: forgotMode === "telebot" ? "rgba(56, 189, 248, 0.15)" : "rgba(255, 255, 255, 0.03)",
                  color: forgotMode === "telebot" ? "#ffffff" : "var(--text-dim)",
                  fontSize: "0.82rem",
                  fontWeight: forgotMode === "telebot" ? 700 : 500,
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
              >
                <TelegramIcon />
                <span>1. Tele Bot (Fast)</span>
              </button>

              <button
                type="button"
                className={`auth-method-tab ${forgotMode === "email" ? "active" : ""}`}
                onClick={() => {
                  if (forgotMode !== "email") {
                    resetForgotFields();
                    setForgotMode("email");
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  padding: "9px 12px",
                  borderRadius: "8px",
                  border: forgotMode === "email" ? "1.5px solid #a78bfa" : "1px solid rgba(255, 255, 255, 0.1)",
                  background: forgotMode === "email" ? "rgba(167, 139, 250, 0.15)" : "rgba(255, 255, 255, 0.03)",
                  color: forgotMode === "email" ? "#ffffff" : "var(--text-dim)",
                  fontSize: "0.82rem",
                  fontWeight: forgotMode === "email" ? 700 : 500,
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
              >
                <Mail size={15} />
                <span>2. Email OTP</span>
              </button>
            </div>

            {/* OPTION 1: TELEGRAM BOT FORGOT PASSWORD */}
            {forgotMode === "telebot" && (
              <>
                {!forgotTgOtpStep ? (
                  /* Step 1: Verify Mobile Number first, then Email */
                  <form onSubmit={handleForgotTelegramInitiate} autoComplete="off">
                    <div style={{ marginBottom: "16px", textAlign: "center" }}>
                      <div style={{ width: "42px", height: "42px", borderRadius: "12px", background: "rgba(56, 189, 248, 0.15)", color: "#38bdf8", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: "8px" }}>
                        <TelegramIcon />
                      </div>
                      <h4 style={{ margin: "0 0 4px", color: "#fff", fontSize: "1rem" }}>Recover via Telegram Bot</h4>
                      <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-dim)" }}>
                        Bot verifies your Mobile Number first, then checks your Email to deliver an instant recovery code.
                      </p>
                    </div>

                    <div className="form-group" id="field-group-forgotMobile">
                      <label className="form-label">Step 1: Registered 10-Digit Mobile Number *</label>
                      <FieldNotice fieldKey="forgotMobile" />
                      <input
                        id="input-forgotMobile"
                        type="tel"
                        className="form-input"
                        style={fieldErrors.forgotMobile ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                        placeholder="e.g. 9876543210"
                        maxLength={10}
                        value={forgotMobile}
                        onChange={(e) => {
                          setForgotMobile(e.target.value);
                          clearFieldError("forgotMobile");
                        }}
                        required
                        autoFocus
                      />
                    </div>

                    <div className="form-group" id="field-group-forgotEmail">
                      <label className="form-label">Step 2: Registered Gmail Address *</label>
                      <FieldNotice fieldKey="forgotEmail" />
                      <input
                        id="input-forgotEmail"
                        type="email"
                        className="form-input"
                        style={fieldErrors.forgotEmail ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                        placeholder="student@example.com"
                        value={forgotEmail}
                        onChange={(e) => {
                          setForgotEmail(e.target.value);
                          clearFieldError("forgotEmail");
                        }}
                        required
                      />
                      <span style={{ fontSize: "0.72rem", color: "var(--text-dim)", marginTop: "3px" }}>
                        Must match the email account registered with this mobile number.
                      </span>
                    </div>

                    <div className="auth-light-info" style={{ background: "rgba(56, 189, 248, 0.08)", border: "1px solid rgba(56, 189, 248, 0.2)", borderRadius: "8px", padding: "10px 12px", marginBottom: "16px", fontSize: "0.75rem", color: "#7dd3fc" }}>
                      ⚡ <strong>Instant Delivery:</strong> Passcode will be delivered directly via Telegram Bot <strong>@fsm_security_otp_bot</strong> with zero email delay.
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading || forgotMobile.length < 10 || !forgotEmail.trim()}
                      style={{ width: "100%", justifyContent: "center", background: "linear-gradient(135deg, #0284c7, #38bdf8)" }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Verifying Credentials...</span>
                        </>
                      ) : (
                        <>
                          <Send size={16} />
                          <span>Request Telegram Bot Passcode</span>
                        </>
                      )}
                    </button>

                    <div style={{ textAlign: "center", marginTop: "16px" }}>
                      <button
                        type="button"
                        onClick={() => {
                          resetAllFormFields();
                          setTab("signin");
                        }}
                        style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", fontSize: "0.8rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                      >
                        <ArrowLeft size={14} />
                        <span>Back to Sign In</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  /* Step 2: Enter Telegram OTP & New Password */
                  <form onSubmit={handleForgotTelegramVerify} autoComplete="off">
                    <div style={{ background: "rgba(56, 189, 248, 0.1)", border: "1px solid rgba(56, 189, 248, 0.3)", borderRadius: "10px", padding: "14px", marginBottom: "16px", textAlign: "center" }}>
                      <div className="auth-light-heading" style={{ fontSize: "0.85rem", fontWeight: 700, color: "#fff", marginBottom: "6px" }}>
                        Passcode Waiting in Telegram Bot
                      </div>
                      <p style={{ margin: "0 0 10px", fontSize: "0.78rem", color: "var(--text-dim)" }}>
                        Click below to open <strong>@fsm_security_otp_bot</strong>:
                      </p>
                      <a
                        href={forgotTgBotLink || "https://t.me/fsm_security_otp_bot"}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "6px",
                          padding: "9px 18px",
                          background: "#2AABEE",
                          color: "#fff",
                          borderRadius: "6px",
                          fontWeight: 700,
                          fontSize: "0.88rem",
                          textDecoration: "none",
                        }}
                      >
                        <TelegramIcon />
                        <span>Open Telegram Bot ↗</span>
                      </a>
                      <p className="auth-light-info" style={{ margin: "10px 0 0", fontSize: "0.76rem", color: "#7dd3fc" }}>
                        🛡️ In the bot: Tap <strong>[ 📲 Verify & Share My Telegram Number ]</strong>, then type your registered <strong>Email Address</strong> to receive your 6-digit passcode.
                      </p>
                    </div>

                    <div className="form-group" id="field-group-forgotTgOtpCode">
                      <label className="form-label" style={{ textAlign: "center", display: "block" }}>
                        6-Digit Recovery Passcode from Telegram *
                      </label>
                      <FieldNotice fieldKey="forgotTgOtpCode" />
                      <input
                        id="input-forgotTgOtpCode"
                        type="text"
                        className="form-input"
                        maxLength={6}
                        placeholder="• • • • • •"
                        value={forgotTgOtpCode}
                        onChange={(e) => {
                          setForgotTgOtpCode(e.target.value.replace(/\D/g, ""));
                          clearFieldError("forgotTgOtpCode");
                        }}
                        style={{
                          textAlign: "center",
                          letterSpacing: "10px",
                          fontSize: "1.45rem",
                          fontWeight: 800,
                          fontFamily: "var(--font-mono)",
                          color: "#38bdf8",
                          padding: "12px",
                          background: "rgba(56, 189, 248, 0.08)",
                          border: fieldErrors.forgotTgOtpCode ? "1.5px solid #f43f5e" : "1.5px solid rgba(56, 189, 248, 0.4)",
                          boxShadow: fieldErrors.forgotTgOtpCode ? "0 0 0 1px #f43f5e" : "none",
                        }}
                        autoFocus
                        required
                      />
                      {forgotTgOtpCode && forgotTgOtpCode.length === 6 && (
                        <div style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: "6px",
                          marginTop: "8px",
                          color: "#10b981",
                          fontSize: "0.84rem",
                          fontWeight: 600,
                          background: "rgba(16, 185, 129, 0.12)",
                          padding: "6px 12px",
                          borderRadius: "8px",
                          border: "1px solid rgba(16, 185, 129, 0.3)",
                        }}>
                          <span>⚡</span>
                          <span>Passcode auto-filled from Telegram! Tap button below to continue.</span>
                        </div>
                      )}
                    </div>

                    <div className="form-group" id="field-group-forgotNewPassword">
                      <label className="form-label">New Password * (Min 6 Characters)</label>
                      <FieldNotice fieldKey="forgotNewPassword" />
                      <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                        <input
                          id="input-forgotNewPassword"
                          type={showForgotNewPassword ? "text" : "password"}
                          className="form-input"
                          style={{
                            width: "100%",
                            paddingRight: "42px",
                            borderColor: fieldErrors.forgotNewPassword ? "#f43f5e" : undefined,
                            boxShadow: fieldErrors.forgotNewPassword ? "0 0 0 1px #f43f5e" : undefined,
                          }}
                          placeholder="Enter your new secure password"
                          value={forgotNewPassword}
                          onChange={(e) => {
                            setForgotNewPassword(e.target.value);
                            clearFieldError("forgotNewPassword");
                          }}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowForgotNewPassword(!showForgotNewPassword)}
                          title={showForgotNewPassword ? "Hide password" : "Show password"}
                          style={{
                            position: "absolute",
                            right: "12px",
                            background: "none",
                            border: "none",
                            padding: "4px",
                            color: showForgotNewPassword ? "#38bdf8" : "var(--text-dim)",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            transition: "color 0.2s ease",
                          }}
                          tabIndex={-1}
                        >
                          {showForgotNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading || forgotTgOtpCode.length < 6 || forgotNewPassword.length < 6}
                      style={{ width: "100%", justifyContent: "center", marginTop: "14px", background: "linear-gradient(135deg, #10b981, #06b6d4)" }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Updating Password...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={16} />
                          <span>Authorize &amp; Set New Password</span>
                        </>
                      )}
                    </button>

                    <div style={{ textAlign: "center", marginTop: "14px" }}>
                      <button
                        type="button"
                        onClick={() => {
                          setForgotTgOtpStep(false);
                          setForgotTgOtpCode("");
                          setError(null);
                        }}
                        style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                      >
                        <ArrowLeft size={13} />
                        <span>Change Mobile or Email</span>
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}

            {/* OPTION 2: EMAIL OTP FORGOT PASSWORD */}
            {forgotMode === "email" && (
              <>
                {!forgotOtpStep ? (
                  /* Forgot Password Step 1: Enter Gmail */
                  <form onSubmit={handleRequestForgotOtp} autoComplete="off">
                    <div style={{ marginBottom: "16px", textAlign: "center" }}>
                      <div style={{ width: "42px", height: "42px", borderRadius: "12px", background: "rgba(139, 92, 246, 0.15)", color: "#a78bfa", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: "8px" }}>
                        <KeyRound size={22} />
                      </div>
                      <h4 style={{ margin: "0 0 4px", color: "#fff", fontSize: "1rem" }}>Recover via Gmail OTP</h4>
                      <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-dim)" }}>
                        Enter your registered Gmail address to receive a recovery passcode in your inbox.
                      </p>
                    </div>

                    <div className="form-group" id="field-group-forgotEmail">
                      <label className="form-label">Registered Gmail Address *</label>
                      <FieldNotice fieldKey="forgotEmail" />
                      <input
                        id="input-forgotEmail"
                        type="email"
                        className="form-input"
                        style={fieldErrors.forgotEmail ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                        placeholder="student@example.com"
                        value={forgotEmail}
                        onChange={(e) => {
                          setForgotEmail(e.target.value);
                          clearFieldError("forgotEmail");
                        }}
                        required
                      />
                      <span style={{ fontSize: "0.72rem", color: "var(--text-dim)", marginTop: "3px" }}>
                        Enter your registered email address to receive your password reset passcode.
                      </span>
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading}
                      style={{ width: "100%", justifyContent: "center", marginTop: "16px", background: "linear-gradient(135deg, #8b5cf6, #3b82f6)" }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Dispatching Reset Code...</span>
                        </>
                      ) : (
                        <>
                          <Send size={16} />
                          <span>Send Password Reset Passcode</span>
                        </>
                      )}
                    </button>

                    <div style={{ textAlign: "center", marginTop: "16px" }}>
                      <button
                        type="button"
                        onClick={() => {
                          resetAllFormFields();
                          setTab("signin");
                        }}
                        style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", fontSize: "0.8rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                      >
                        <ArrowLeft size={14} />
                        <span>Back to Sign In</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  /* Forgot Password Step 2: Enter OTP & New Password */
                  <form onSubmit={handleVerifyForgotOtp} autoComplete="off">
                    <div className="form-group" id="field-group-forgotOtpCode">
                      <label className="form-label" style={{ textAlign: "center", display: "block" }}>
                        6-Digit Recovery Passcode *
                      </label>
                      <FieldNotice fieldKey="forgotOtpCode" />
                      <input
                        id="input-forgotOtpCode"
                        type="text"
                        className="form-input"
                        maxLength={6}
                        placeholder="• • • • • •"
                        value={forgotOtpCode}
                        onChange={(e) => {
                          setForgotOtpCode(e.target.value.replace(/\D/g, ""));
                          clearFieldError("forgotOtpCode");
                        }}
                        style={{
                          textAlign: "center",
                          letterSpacing: "10px",
                          fontSize: "1.45rem",
                          fontWeight: 800,
                          fontFamily: "var(--font-mono)",
                          color: "#a78bfa",
                          padding: "12px",
                          background: "rgba(139, 92, 246, 0.08)",
                          border: fieldErrors.forgotOtpCode ? "1.5px solid #f43f5e" : "1.5px solid rgba(139, 92, 246, 0.4)",
                          boxShadow: fieldErrors.forgotOtpCode ? "0 0 0 1px #f43f5e" : "none",
                        }}
                        autoFocus
                        required
                      />
                    </div>

                    <div className="form-group" id="field-group-forgotNewPassword">
                      <label className="form-label">New Password * (Min 6 Characters)</label>
                      <FieldNotice fieldKey="forgotNewPassword" />
                      <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                        <input
                          id="input-forgotNewPassword"
                          type={showForgotNewPassword ? "text" : "password"}
                          className="form-input"
                          style={{
                            width: "100%",
                            paddingRight: "42px",
                            borderColor: fieldErrors.forgotNewPassword ? "#f43f5e" : undefined,
                            boxShadow: fieldErrors.forgotNewPassword ? "0 0 0 1px #f43f5e" : undefined,
                          }}
                          placeholder="Enter your new secure password"
                          value={forgotNewPassword}
                          onChange={(e) => {
                            setForgotNewPassword(e.target.value);
                            clearFieldError("forgotNewPassword");
                          }}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowForgotNewPassword(!showForgotNewPassword)}
                          title={showForgotNewPassword ? "Hide password" : "Show password"}
                          style={{
                            position: "absolute",
                            right: "12px",
                            background: "none",
                            border: "none",
                            padding: "4px",
                            color: showForgotNewPassword ? "#a78bfa" : "var(--text-dim)",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            transition: "color 0.2s ease",
                          }}
                          tabIndex={-1}
                        >
                          {showForgotNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading || forgotOtpCode.length < 6 || forgotNewPassword.length < 6}
                      style={{ width: "100%", justifyContent: "center", marginTop: "14px", background: "linear-gradient(135deg, #10b981, #06b6d4)" }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Updating Password...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={16} />
                          <span>Authorize &amp; Set New Password</span>
                        </>
                      )}
                    </button>

                    <div style={{ textAlign: "center", marginTop: "14px" }}>
                      <button
                        type="button"
                        onClick={() => {
                          setForgotOtpStep(false);
                          setForgotOtpCode("");
                          setError(null);
                        }}
                        style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                      >
                        <ArrowLeft size={13} />
                        <span>Change Recovery Email</span>
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        )}

        {/* Bottom Flip Trigger on Front Face */}
        {tab === "signin" && !isGoogleOnboarding && !showPostRegPasskeyPrompt && (
          <div style={{ textAlign: "center", marginTop: "10px", fontSize: "0.82rem", color: "#64748b" }}>
            New user?{" "}
            <button
              type="button"
              className="auth-flip-trigger-btn"
              onClick={() => {
                resetAllFormFields();
                setTab("signup");
              }}
            >
              Create Account ➔
            </button>
          </div>
        )}
      </div>

      {/* =================================================================
          BACK FACE (Student Sign Up)
          ================================================================= */}
      <div className={`auth-card-face auth-card-back ${tab === "signup" && !isGoogleOnboarding && !showPostRegPasskeyPrompt ? "face-active" : "face-hidden"}`}>
        {/* Passcard Back Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px", paddingBottom: "10px", borderBottom: "1px solid #e2e8f0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
            <FsmHexLogo size={34} />
            <div>
              <div style={{ fontSize: "0.66rem", fontWeight: 800, letterSpacing: "0.06em", color: "#4f46e5", textTransform: "uppercase" }}>
                Student Registration
              </div>
              <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "#1e293b" }}>
                Enroll for Lifetime Free Access
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <button
              className="modal-close-btn"
              onClick={onClose}
              type="button"
              title="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Capsule Navigation Tabs on Back Face */}
        {!isMaintenanceMode && (
          <div className="auth-capsule-tabs">
            <button
              className={`auth-capsule-tab ${tab === "signin" ? "active" : ""}`}
              onClick={() => {
                resetAllFormFields();
                setTab("signin");
              }}
              type="button"
            >
              <LogIn size={14} />
              <span>Sign In</span>
            </button>
            <button
              className={`auth-capsule-tab ${tab === "signup" ? "active" : ""}`}
              onClick={() => {
                resetAllFormFields();
                setTab("signup");
              }}
              type="button"
            >
              <UserPlus size={14} />
              <span>Student Sign Up</span>
            </button>
          </div>
        )}

        {/* Regular Error Alert Box on Back Face */}
        {error && tab === "signup" && !purgedAccountNotice && Object.keys(fieldErrors).length === 0 && (
          <div
            id="auth-back-top-error-banner"
            className="auth-error-banner"
            style={{
              background: "#fef2f2",
              border: "1.5px solid #ef4444",
              color: "#b91c1c",
              padding: "12px 14px",
              borderRadius: "12px",
              marginBottom: "14px",
              fontSize: "0.85rem",
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
            }}
          >
            <AlertCircle size={18} style={{ color: "#ef4444", flexShrink: 0, marginTop: "2px" }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 800, color: "#dc2626", marginBottom: "3px" }}>Authentication Alert</div>
              <div style={{ lineHeight: "1.45" }}>{error}</div>
            </div>
          </div>
        )}

        {/* ================= TAB 3: SIGN UP ================= */}
        {tab === "signup" && !isGoogleOnboarding && (
          <div>
            {/* 1. Continue with Google (Top Option 1) */}
            <button
              type="button"
              className="btn-google-auth"
              onClick={handleGoogleSignIn}
              disabled={loading}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px",
                padding: "11px 16px",
                background: "#ffffff",
                color: "#1f2937",
                border: "1px solid #e5e7eb",
                borderRadius: "var(--radius-md)",
                fontSize: "0.9rem",
                fontWeight: 600,
                cursor: "pointer",
                transition: "all 0.2s ease",
                boxShadow: "0 2px 8px rgba(0,0,0,0.12)",
                marginBottom: "14px",
              }}
            >
              <GoogleIcon />
              <span>1. Continue with Google</span>
            </button>

            {/* Divider */}
            <div style={{ display: "flex", alignItems: "center", margin: "14px 0", gap: "10px" }}>
              <div style={{ flex: 1, height: "1px", background: "rgba(255, 255, 255, 0.1)" }} />
              <span style={{ fontSize: "0.72rem", color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                or select registration method
              </span>
              <div style={{ flex: 1, height: "1px", background: "rgba(255, 255, 255, 0.1)" }} />
            </div>

            {/* Registration Method Selector: 2. For Tele Bot | 3. OTP with Email */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "16px" }}>
              <button
                type="button"
                className={`auth-method-tab ${regMode === "telebot" ? "active" : ""}`}
                onClick={() => {
                  setError(null);
                  if (regMode !== "telebot") {
                    resetSignUpFields();
                    setRegMode("telebot");
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  padding: "9px 8px",
                  borderRadius: "8px",
                  border: regMode === "telebot" ? "1.5px solid #38bdf8" : "1px solid rgba(255, 255, 255, 0.1)",
                  background: regMode === "telebot" ? "rgba(56, 189, 248, 0.15)" : "rgba(255, 255, 255, 0.03)",
                  color: regMode === "telebot" ? "#ffffff" : "var(--text-dim)",
                  fontSize: "0.78rem",
                  fontWeight: regMode === "telebot" ? 700 : 500,
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
              >
                <TelegramIcon />
                <span>2. For Tele Bot</span>
              </button>

              <button
                type="button"
                className={`auth-method-tab ${regMode === "email" ? "active" : ""}`}
                onClick={() => {
                  setError(null);
                  if (regMode !== "email") {
                    resetSignUpFields();
                    setRegMode("email");
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  padding: "9px 8px",
                  borderRadius: "8px",
                  border: regMode === "email" ? "1.5px solid #a78bfa" : "1px solid rgba(255, 255, 255, 0.1)",
                  background: regMode === "email" ? "rgba(167, 139, 250, 0.15)" : "rgba(255, 255, 255, 0.03)",
                  color: regMode === "email" ? "#ffffff" : "var(--text-dim)",
                  fontSize: "0.78rem",
                  fontWeight: regMode === "email" ? 700 : 500,
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
              >
                <Mail size={14} />
                <span>3. OTP with Email</span>
              </button>
            </div>

            {/* METHOD 2: TELEGRAM BOT VERIFICATION */}
            {regMode === "telebot" && (
              <>
                {!regTgStep ? (
                  <form onSubmit={handleSignUpTelegramInitiate} autoComplete="off">
                    <div className="form-group" id="field-group-name">
                      <label className="form-label">Full Name *</label>
                      <FieldNotice fieldKey="name" />
                      <input
                        id="input-name"
                        type="text"
                        className="form-input"
                        style={fieldErrors.name ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                        placeholder="Enter your full name"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          clearFieldError("name");
                        }}
                        required
                      />
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                      <div className="form-group" id="field-group-mobile">
                        <label className="form-label">Mobile Number *</label>
                        <FieldNotice fieldKey="mobile" />
                        <input
                          id="input-mobile"
                          type="tel"
                          className="form-input"
                          style={fieldErrors.mobile ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                          placeholder="10-digit number"
                          value={mobile}
                          onChange={(e) => {
                            setMobile(e.target.value);
                            clearFieldError("mobile");
                          }}
                          maxLength={10}
                          required
                        />
                      </div>

                      <div className="form-group" id="field-group-email">
                        <label className="form-label">Email Address *</label>
                        <FieldNotice fieldKey="email" />
                        <input
                          id="input-email"
                          type="email"
                          className="form-input"
                          style={fieldErrors.email ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                          placeholder="student@example.com"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            clearFieldError("email");
                          }}
                          required
                        />
                      </div>
                    </div>

                    <div className="form-group" id="field-group-college">
                      <label className="form-label">College Name *</label>
                      <FieldNotice fieldKey="college" />
                      <input
                        id="input-college"
                        type="text"
                        className="form-input"
                        style={fieldErrors.college ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                        placeholder="e.g. College name"
                        value={college}
                        onChange={(e) => {
                          setCollege(e.target.value);
                          clearFieldError("college");
                        }}
                        required
                      />
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                      <div className="form-group" id="field-group-year">
                        <label className="form-label">Academic Year</label>
                        <FieldNotice fieldKey="year" />
                        <select
                          id="input-year"
                          className="form-select"
                          style={fieldErrors.year ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                          value={year}
                          onChange={(e) => {
                            setYear(e.target.value);
                            clearFieldError("year");
                          }}
                        >
                          <option value="1st Year">1st Year</option>
                          <option value="2nd Year">2nd Year</option>
                          <option value="3rd Year">3rd Year</option>
                          <option value="4th Year">4th Year</option>
                          <option value="Post Graduate">Post Graduate / M.Tech</option>
                          <option value="Faculty / Other">Faculty / Other</option>
                        </select>
                      </div>

                      <div className="form-group" id="field-group-signUpPassword">
                        <label className="form-label">Password * (Min 6 chars)</label>
                        <FieldNotice fieldKey="signUpPassword" />
                        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                          <input
                            id="input-signUpPassword"
                            type={showSignUpPassword ? "text" : "password"}
                            className="form-input"
                            style={{
                              width: "100%",
                              paddingRight: "42px",
                              borderColor: fieldErrors.signUpPassword ? "#f43f5e" : undefined,
                              boxShadow: fieldErrors.signUpPassword ? "0 0 0 1px #f43f5e" : undefined,
                            }}
                            placeholder="Min 6 characters"
                            value={signUpPassword}
                            onChange={(e) => {
                              setSignUpPassword(e.target.value);
                              clearFieldError("signUpPassword");
                            }}
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                            title={showSignUpPassword ? "Hide password" : "Show password"}
                            style={{
                              position: "absolute",
                              right: "12px",
                              background: "none",
                              border: "none",
                              padding: "4px",
                              color: showSignUpPassword ? "#38bdf8" : "var(--text-dim)",
                              cursor: "pointer",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              transition: "color 0.2s ease",
                            }}
                            tabIndex={-1}
                          >
                            {showSignUpPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="auth-light-info" style={{ background: "rgba(56, 189, 248, 0.08)", border: "1px solid rgba(56, 189, 248, 0.2)", borderRadius: "8px", padding: "10px 12px", marginBottom: "16px", fontSize: "0.75rem", color: "#7dd3fc" }}>
                      ⚡ <strong>Instant Bot Verification:</strong> 6-digit OTP verification code will be delivered instantly via Telegram Bot.
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading}
                      style={{ width: "100%", justifyContent: "center", background: "linear-gradient(135deg, #0284c7, #38bdf8)" }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Preparing Verification...</span>
                        </>
                      ) : (
                        <>
                          <TelegramIcon />
                          <span>Get OTP via Telegram Bot</span>
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  /* Step 2: Enter Telegram OTP */
                  <form onSubmit={handleSignUpTelegramVerify} autoComplete="off">
                    <div style={{ background: "rgba(56, 189, 248, 0.1)", border: "1px solid rgba(56, 189, 248, 0.3)", borderRadius: "10px", padding: "16px", marginBottom: "16px", textAlign: "center" }}>
                      <div className="auth-light-heading" style={{ fontSize: "0.9rem", fontWeight: 700, color: "#fff", marginBottom: "6px" }}>
                        Verification Waiting in Telegram Bot
                      </div>
                      <p style={{ margin: "0 0 10px", fontSize: "0.78rem", color: "var(--text-dim)", lineHeight: "1.4" }}>
                        Tap the button below to open <strong>@fsm_security_otp_bot</strong>:
                      </p>

                      <div style={{ display: "flex", justifyContent: "center", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            window.open(regTgBotLink || "https://t.me/fsm_security_otp_bot", "_blank", "noopener,noreferrer");
                          }}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "8px",
                            padding: "9px 18px",
                            background: "#2AABEE",
                            color: "#fff",
                            borderRadius: "6px",
                            fontWeight: 700,
                            fontSize: "0.84rem",
                            border: "none",
                            cursor: "pointer",
                          }}
                        >
                          <TelegramIcon />
                          <span>Open Telegram Bot ↗</span>
                        </button>
                      </div>

                      <p className="auth-light-info" style={{ margin: "10px 0 0", fontSize: "0.76rem", color: "#7dd3fc" }}>
                        🛡️ In the bot, tap <strong>[ 📲 Verify & Share My Telegram Number ]</strong> to receive your 6-digit passcode.
                      </p>
                    </div>

                    <div className="form-group" id="field-group-regTgOtpCode">
                      <label className="form-label" style={{ textAlign: "center", display: "block" }}>
                        6-Digit Verification Passcode from Telegram *
                      </label>
                      <FieldNotice fieldKey="regTgOtpCode" />
                      <input
                        id="input-regTgOtpCode"
                        type="text"
                        className="form-input"
                        maxLength={6}
                        placeholder="• • • • • •"
                        value={regTgOtpCode}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, "").slice(0, 6);
                          setRegTgOtpCode(val);
                          clearFieldError("regTgOtpCode");
                          if (val.length === 6 && !loading) {
                            handleSignUpTelegramVerify(null, val);
                          }
                        }}
                        style={{
                          textAlign: "center",
                          letterSpacing: "10px",
                          fontSize: "1.45rem",
                          fontWeight: 800,
                          fontFamily: "var(--font-mono)",
                          color: "#38bdf8",
                          padding: "12px",
                          background: "rgba(56, 189, 248, 0.08)",
                          border: fieldErrors.regTgOtpCode ? "1.5px solid #f43f5e" : "1.5px solid rgba(56, 189, 248, 0.4)",
                          boxShadow: fieldErrors.regTgOtpCode ? "0 0 0 1px #f43f5e" : "none",
                        }}
                        autoFocus
                        required
                      />
                      {regTgOtpCode && regTgOtpCode.length === 6 && (
                        <div style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: "6px",
                          marginTop: "8px",
                          color: "#10b981",
                          fontSize: "0.84rem",
                          fontWeight: 600,
                          background: "rgba(16, 185, 129, 0.12)",
                          padding: "6px 12px",
                          borderRadius: "8px",
                          border: "1px solid rgba(16, 185, 129, 0.3)",
                        }}>
                          <span>⚡</span>
                          <span>Passcode auto-filled from Telegram! Tap button below to continue.</span>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading || regTgOtpCode.length < 6}
                      style={{
                        width: "100%",
                        justifyContent: "center",
                        marginTop: "14px",
                        background: "linear-gradient(135deg, #0284c7, #06b6d4)",
                      }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Activating Account...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck size={16} />
                          <span>Complete Registration &amp; Access Vault</span>
                        </>
                      )}
                    </button>

                    <div style={{ textAlign: "center", marginTop: "14px" }}>
                      <button
                        type="button"
                        onClick={() => {
                          setRegTgStep(false);
                          setRegTgOtpCode("");
                          setError(null);
                        }}
                        style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                      >
                        <ArrowLeft size={13} />
                        <span>Edit Details</span>
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}

            {/* METHOD 3: EMAIL OTP VERIFICATION */}
            {regMode === "email" && (
              <>
                {!signUpOtpStep ? (
                  <form onSubmit={handleRequestSignUpOtp} autoComplete="off">
                    <div className="form-group" id="field-group-name-email">
                      <label className="form-label">Full Name *</label>
                      <FieldNotice fieldKey="name" />
                      <input
                        id="input-name-email"
                        type="text"
                        className="form-input"
                        style={fieldErrors.name ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                        placeholder="Enter your full name"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          clearFieldError("name");
                        }}
                        required
                      />
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                      <div className="form-group" id="field-group-mobile-email">
                        <label className="form-label">Mobile Number *</label>
                        <FieldNotice fieldKey="mobile" />
                        <input
                          id="input-mobile-email"
                          type="tel"
                          className="form-input"
                          style={fieldErrors.mobile ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                          placeholder="10-digit number"
                          value={mobile}
                          onChange={(e) => {
                            setMobile(e.target.value);
                            clearFieldError("mobile");
                          }}
                          maxLength={10}
                          required
                        />
                      </div>

                      <div className="form-group" id="field-group-email-email">
                        <label className="form-label">Email Address *</label>
                        <FieldNotice fieldKey="email" />
                        <input
                          id="input-email-email"
                          type="email"
                          className="form-input"
                          style={fieldErrors.email ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                          placeholder="student@example.com"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            clearFieldError("email");
                          }}
                          required
                        />
                      </div>
                    </div>

                    <div className="form-group" id="field-group-college-email">
                      <label className="form-label">College Name *</label>
                      <FieldNotice fieldKey="college" />
                      <input
                        id="input-college-email"
                        type="text"
                        className="form-input"
                        style={fieldErrors.college ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                        placeholder="e.g. College name"
                        value={college}
                        onChange={(e) => {
                          setCollege(e.target.value);
                          clearFieldError("college");
                        }}
                        required
                      />
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                      <div className="form-group" id="field-group-year">
                        <label className="form-label">Academic Year</label>
                        <FieldNotice fieldKey="year" />
                        <select
                          id="input-year"
                          className="form-select"
                          style={fieldErrors.year ? { borderColor: "#f43f5e", boxShadow: "0 0 0 1px #f43f5e" } : {}}
                          value={year}
                          onChange={(e) => {
                            setYear(e.target.value);
                            clearFieldError("year");
                          }}
                        >
                          <option value="1st Year">1st Year</option>
                          <option value="2nd Year">2nd Year</option>
                          <option value="3rd Year">3rd Year</option>
                          <option value="4th Year">4th Year</option>
                          <option value="Post Graduate">Post Graduate / M.Tech</option>
                          <option value="Faculty / Other">Faculty / Other</option>
                        </select>
                      </div>

                      <div className="form-group" id="field-group-signUpPassword-email">
                        <label className="form-label">Password * (Min 6 chars)</label>
                        <FieldNotice fieldKey="signUpPassword" />
                        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                          <input
                            id="input-signUpPassword-email"
                            type={showSignUpPassword ? "text" : "password"}
                            className="form-input"
                            style={{
                              width: "100%",
                              paddingRight: "42px",
                              borderColor: fieldErrors.signUpPassword ? "#f43f5e" : undefined,
                              boxShadow: fieldErrors.signUpPassword ? "0 0 0 1px #f43f5e" : undefined,
                            }}
                            placeholder="Min 6 characters"
                            value={signUpPassword}
                            onChange={(e) => {
                              setSignUpPassword(e.target.value);
                              clearFieldError("signUpPassword");
                            }}
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                            title={showSignUpPassword ? "Hide password" : "Show password"}
                            style={{
                              position: "absolute",
                              right: "12px",
                              background: "none",
                              border: "none",
                              padding: "4px",
                              color: showSignUpPassword ? "#a78bfa" : "var(--text-dim)",
                              cursor: "pointer",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              transition: "color 0.2s ease",
                            }}
                            tabIndex={-1}
                          >
                            {showSignUpPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading}
                      style={{ width: "100%", justifyContent: "center", marginTop: "16px" }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Dispatching OTP...</span>
                        </>
                      ) : (
                        <>
                          <Mail size={16} />
                          <span>Continue with Email OTP Verification</span>
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifySignUpOtp} autoComplete="off">
                    <div style={{ marginBottom: "16px", textAlign: "center" }}>
                      <div style={{ width: "44px", height: "44px", borderRadius: "12px", background: "rgba(56, 189, 248, 0.15)", color: "#38bdf8", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: "8px" }}>
                        <ShieldCheck size={24} />
                      </div>
                      <h4 style={{ margin: "0 0 4px", color: "#fff", fontSize: "1.05rem" }}>Verify Student Email</h4>
                      <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-dim)" }}>
                        Enter the 6-digit verification code dispatched to <strong className="auth-light-link" style={{ color: "#38bdf8" }}>{email}</strong>
                      </p>
                    </div>

                    <div className="form-group" id="field-group-signUpOtpCode">
                      <label className="form-label" style={{ textAlign: "center", display: "block" }}>
                        6-Digit Verification Passcode *
                      </label>
                      <FieldNotice fieldKey="signUpOtpCode" />
                      <input
                        id="input-signUpOtpCode"
                        type="text"
                        className="form-input"
                        maxLength={6}
                        placeholder="• • • • • •"
                        value={signUpOtpCode}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, "").slice(0, 6);
                          setSignUpOtpCode(val);
                          clearFieldError("signUpOtpCode");
                          if (val.length === 6 && !loading) {
                            handleVerifySignUpOtp(null, val);
                          }
                        }}
                        style={{
                          textAlign: "center",
                          letterSpacing: "10px",
                          fontSize: "1.45rem",
                          fontWeight: 800,
                          fontFamily: "var(--font-mono)",
                          color: "#38bdf8",
                          padding: "12px",
                          background: "rgba(56, 189, 248, 0.08)",
                          border: fieldErrors.signUpOtpCode ? "1.5px solid #f43f5e" : "1.5px solid rgba(56, 189, 248, 0.4)",
                          boxShadow: fieldErrors.signUpOtpCode ? "0 0 0 1px #f43f5e" : "none",
                        }}
                        autoFocus
                        required
                      />
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={loading || signUpOtpCode.length < 6}
                      style={{ width: "100%", justifyContent: "center", marginTop: "14px", background: "linear-gradient(135deg, #0284c7, #06b6d4)" }}
                    >
                      {loading ? (
                        <>
                          <div className="spinner"></div>
                          <span>Verifying &amp; Registering...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck size={16} />
                          <span>Verify OTP &amp; Complete Registration</span>
                        </>
                      )}
                    </button>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "16px" }}>
                      <button
                        type="button"
                        onClick={() => {
                          setSignUpOtpStep(false);
                          setSignUpOtpCode("");
                          setError(null);
                        }}
                        style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                      >
                        <ArrowLeft size={13} />
                        <span>Edit Details</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleResendSignUpOtp}
                        disabled={loading}
                        style={{ background: "none", border: "none", color: "var(--accent-cyan)", cursor: "pointer", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: 600 }}
                      >
                        <RefreshCw size={13} />
                        <span>Resend OTP</span>
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}


            {/* Back to sign in link */}
            <div style={{ textAlign: "center", fontSize: "0.82rem", color: "#64748b", marginTop: "14px" }}>
              Already registered?{" "}
              <button
                type="button"
                className="auth-flip-trigger-btn"
                onClick={() => {
                  resetAllFormFields();
                  setTab("signin");
                }}
              >
                Sign In ➔
              </button>
            </div>
          </div>
        )}
            </div>

          </div>
          )}
        </div>
      </div>
    </div>
  );
}
