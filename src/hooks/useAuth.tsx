import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, onSnapshot, updateDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';

export type SystemRole =
  | 'Super User'
  | 'Admin'
  | 'Cashier'
  | 'Quality Controller'
  | 'Supervisor'
  | 'Manager'
  | 'Director'
  | 'Milk Receiving Unit (MRU)'
  | 'Field Extension Officer'
  | 'Viewer';

export function normalizeRoleName(role?: string | null): string | null {
  if (!role) return null;
  if (role.trim().toLowerCase() === 'factory clerk') {
    return 'Milk Receiving Unit (MRU)';
  }
  return role;
}

export type PageAccessLevel = 'none' | 'read' | 'write' | 'both';

export interface PageAccessPermissions {
  level: PageAccessLevel;
  hasCustomOverride: boolean;
  canViewPage: boolean;
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
  isReadOnly: boolean;
  isWriteOnly: boolean;
}

const PAGE_ACCESS_ALIASES: Record<string, string[]> = {
  Funds: ['Funds', 'Funds Received'],
  'Funds Received': ['Funds', 'Funds Received'],
  Admin: ['Admin', 'Admin Panel'],
  'Admin Panel': ['Admin', 'Admin Panel'],
  'Goods Received': ['Factory Intake', 'Goods Received'],
  'Factory Intake': ['Factory Intake', 'Goods Received'],
};

export function normalizePageAccessValue(val: boolean | PageAccessLevel | undefined | null): PageAccessLevel | null {
  if (val === undefined || val === null) return null;
  if (val === 'none' || val === 'read' || val === 'write' || val === 'both') return val;
  if (val === true) return 'both';
  if (val === false) return 'none';
  return null;
}

interface UserProfile {
  uid: string;
  fullName: string;
  username: string;
  role: SystemRole | 'Factory Clerk';
  roleOverride?: SystemRole | 'Factory Clerk' | null;
  mccIds: string[];
  status: 'pending' | 'active' | 'inactive';
  email: string;
  customPermissions?: {
    pages?: { [page: string]: boolean | PageAccessLevel };
    dashboard?: { [widget: string]: boolean };
  };
}

interface RolePermissions {
  [role: string]: {
    pages: { [page: string]: boolean | PageAccessLevel };
    dashboard: { [widget: string]: boolean };
  };
}

export function resolvePageAccess(
  profile: UserProfile | null,
  effectiveRole: string | null,
  permissions: RolePermissions | null,
  pageName: string,
  roleDefaultCanWrite = true
): PageAccessPermissions {
  const isPrimaryAdmin = profile?.email?.toLowerCase() === 'mtaniwambura@gmail.com';
  const isAdminRole = effectiveRole === 'Admin' || effectiveRole === 'Super User' || isPrimaryAdmin;
  if (isAdminRole) {
    return {
      level: 'both',
      hasCustomOverride: false,
      canViewPage: true,
      canRead: true,
      canWrite: true,
      canDelete: true,
      isReadOnly: false,
      isWriteOnly: false,
    };
  }

  const candidateKeys = PAGE_ACCESS_ALIASES[pageName] || [pageName];

  // Check explicit user-level custom permissions first
  if (profile?.customPermissions?.pages) {
    for (const key of candidateKeys) {
      const normalized = normalizePageAccessValue(profile.customPermissions.pages[key]);
      if (normalized !== null) {
        return {
          level: normalized,
          hasCustomOverride: true,
          canViewPage: normalized !== 'none',
          canRead: normalized === 'read' || normalized === 'both',
          canWrite: normalized === 'write' || normalized === 'both',
          canDelete: normalized === 'write' || normalized === 'both',
          isReadOnly: normalized === 'read',
          isWriteOnly: normalized === 'write',
        };
      }
    }
  }

  // Fallback to role-level permissions
  if (permissions && effectiveRole && permissions[effectiveRole]?.pages) {
    for (const key of candidateKeys) {
      const normalized = normalizePageAccessValue(permissions[effectiveRole].pages[key]);
      if (normalized !== null) {
        if (normalized === 'none') {
          return {
            level: 'none',
            hasCustomOverride: false,
            canViewPage: false,
            canRead: false,
            canWrite: false,
            canDelete: false,
            isReadOnly: false,
            isWriteOnly: false,
          };
        }
        const effectiveLevel: PageAccessLevel =
          normalized === 'both' ? (roleDefaultCanWrite ? 'both' : 'read') : normalized;
        return {
          level: effectiveLevel,
          hasCustomOverride: false,
          canViewPage: true,
          canRead: effectiveLevel === 'read' || effectiveLevel === 'both',
          canWrite: effectiveLevel === 'write' || effectiveLevel === 'both',
          canDelete: effectiveLevel === 'write' || effectiveLevel === 'both',
          isReadOnly: effectiveLevel === 'read',
          isWriteOnly: effectiveLevel === 'write',
        };
      }
    }
  }

  const defaultLevel: PageAccessLevel = roleDefaultCanWrite ? 'both' : 'read';
  return {
    level: defaultLevel,
    hasCustomOverride: false,
    canViewPage: true,
    canRead: true,
    canWrite: roleDefaultCanWrite,
    canDelete: roleDefaultCanWrite,
    isReadOnly: !roleDefaultCanWrite,
    isWriteOnly: false,
  };
}

interface AuthContextType {
  user: FirebaseUser | null;
  profile: UserProfile | null;
  effectiveRole: string | null;
  permissions: RolePermissions | null;
  loading: boolean;
  isAuthReady: boolean;
}

const PROFILE_CACHE_KEY = 'jambo_auth_profile_v1';
const PERMS_CACHE_KEY = 'jambo_role_perms_v1';

function readCachedProfile(uid?: string): UserProfile | null {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed?.uid === uid ? parsed : null;
  } catch {
    return null;
  }
}

function readCachedPermissions(): RolePermissions | null {
  try {
    const raw = localStorage.getItem(PERMS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as RolePermissions) : null;
  } catch {
    return null;
  }
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  profile: null,
  effectiveRole: null,
  permissions: null,
  loading: true,
  isAuthReady: false,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [permissions, setPermissions] = useState<RolePermissions | null>(() => readCachedPermissions());
  const [loading, setLoading] = useState(true);
  const [isAuthReady, setIsAuthReady] = useState(false);

  useEffect(() => {
    let unsubscribeProfile: (() => void) | null = null;
    let unsubscribePermissions: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setIsAuthReady(true);

      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      if (unsubscribePermissions) {
        unsubscribePermissions();
        unsubscribePermissions = null;
      }

      if (firebaseUser) {
        // Hydrate immediately from local cache for returning users so UI renders without waiting on network
        const cached = readCachedProfile(firebaseUser.uid);
        if (cached) {
          setProfile(cached);
          setLoading(false);
        }

        // Listen to profile changes immediately (non-blocking)
        const profileRef = doc(db, 'users', firebaseUser.uid);
        unsubscribeProfile = onSnapshot(
          profileRef,
          (docSnap) => {
            if (docSnap.exists()) {
              const nextProfile = { uid: firebaseUser.uid, email: firebaseUser.email || '', ...docSnap.data() } as UserProfile;
              setProfile(nextProfile);
              try {
                const serialized = JSON.stringify(nextProfile);
                if (serialized.length <= 32_768) {
                  localStorage.setItem(PROFILE_CACHE_KEY, serialized);
                } else {
                  localStorage.removeItem(PROFILE_CACHE_KEY);
                }
              } catch {
                try {
                  localStorage.removeItem(PROFILE_CACHE_KEY);
                } catch {
                  // Ignore storage cleanup errors
                }
              }
            } else {
              setProfile(null);
            }
            setLoading(false);
          },
          (error) => {
            handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`);
            setLoading(false);
          }
        );

        // Listen to role permissions
        unsubscribePermissions = onSnapshot(
          doc(db, 'settings', 'role_permissions'),
          (docSnap) => {
            if (docSnap.exists()) {
              const perms = docSnap.data() as RolePermissions;
              setPermissions(perms);
              try {
                const serialized = JSON.stringify(perms);
                if (serialized.length <= 32_768) {
                  localStorage.setItem(PERMS_CACHE_KEY, serialized);
                } else {
                  localStorage.removeItem(PERMS_CACHE_KEY);
                }
              } catch {
                try {
                  localStorage.removeItem(PERMS_CACHE_KEY);
                } catch {
                  // Ignore storage cleanup errors
                }
              }
            }
          },
          (error) => {
            handleFirestoreError(error, OperationType.LIST, 'settings/role_permissions');
          }
        );

        // Non-blocking primary admin role sync in background
        if (firebaseUser.email?.toLowerCase() === 'mtaniwambura@gmail.com') {
          getDoc(profileRef)
            .then(async (docSnap) => {
              if (docSnap.exists()) {
                const data = docSnap.data();
                if (data.role !== 'Super User' || data.roleOverride || data.status !== 'active') {
                  await updateDoc(profileRef, {
                    role: 'Super User',
                    roleOverride: null,
                    status: 'active'
                  });
                }
              } else {
                await setDoc(profileRef, {
                  fullName: firebaseUser.displayName || 'Mtani Mtani',
                  username: 'mtani',
                  role: 'Super User',
                  mccIds: [],
                  status: 'active',
                  email: firebaseUser.email,
                  createdAt: new Date().toISOString()
                });
              }
            })
            .catch((err) => {
              console.error('Error in auth role sync:', err);
            });
        }
      } else {
        setProfile(null);
        try {
          localStorage.removeItem(PROFILE_CACHE_KEY);
        } catch {
          // Ignore
        }
        setLoading(false);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeProfile) unsubscribeProfile();
      if (unsubscribePermissions) unsubscribePermissions();
    };
  }, []);

  const effectiveRole = profile?.email?.toLowerCase() === 'mtaniwambura@gmail.com'
    ? 'Super User'
    : normalizeRoleName(profile?.roleOverride || profile?.role || null);

  return (
    <AuthContext.Provider value={{ user, profile, effectiveRole, permissions, loading, isAuthReady }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
