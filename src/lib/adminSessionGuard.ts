import { AdminPermissionKey, AuthSessionUser, SystemUser } from '../types';

const ADMIN_SESSION_STORAGE_KEY = 'abf_admin_session_v1';
const USERS_STORAGE_KEY = 'abf_system_users_v2';
const SUPER_ADMIN_USERNAME = 'alahsaey';
const SUPER_ADMIN_USER_ID = 'user_alahsaey';
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

interface StoredLocalAdminSession {
  userId: string;
  username: string;
  role: AuthSessionUser['role'];
  authMethod: AuthSessionUser['authMethod'];
  loginAt: number;
}

let inMemoryAdminUser: AuthSessionUser | null = null;

function readUsersDirectory(): SystemUser[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function setLocalAdminSession(user: AuthSessionUser | null): void {
  inMemoryAdminUser = user;
  try {
    if (typeof localStorage === 'undefined') return;
    if (!user) {
      localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
      return;
    }
    const snapshot: StoredLocalAdminSession = {
      userId: user.id,
      username: user.username,
      role: user.role,
      authMethod: user.authMethod,
      loginAt: Date.now(),
    };
    localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage access limitations in restricted browsers
  }
}

export function getLocalAdminSession(): AuthSessionUser | null {
  if (inMemoryAdminUser) return inMemoryAdminUser;

  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLocalAdminSession>;
    if (!parsed?.username || !parsed?.loginAt) return null;
    if (Date.now() - Number(parsed.loginAt) > SESSION_MAX_AGE_MS) {
      localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
      return null;
    }

    const cleanUsername = String(parsed.username).trim().toLowerCase();
    const users = readUsersDirectory();
    const matched = users.find(
      (u) => u.username.trim().toLowerCase() === cleanUsername || u.id === parsed.userId
    );

    if (matched) {
      if (!matched.isActive) {
        localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
        return null;
      }
      const restored: AuthSessionUser = {
        id: matched.id,
        username: matched.username,
        fullName: matched.fullName,
        role: matched.role,
        permissions: matched.permissions,
        biometricEnabled: Boolean(matched.biometricEnabled && matched.credentialIds?.length),
        authMethod: parsed.authMethod || 'password',
        isProtected: Boolean(matched.isProtected || matched.username === SUPER_ADMIN_USERNAME),
      };
      inMemoryAdminUser = restored;
      return restored;
    }

    // Fallback specifically for the built-in protected super_admin if local directory was cleared
    if (cleanUsername === SUPER_ADMIN_USERNAME) {
      const restoredSuperAdmin: AuthSessionUser = {
        id: SUPER_ADMIN_USER_ID,
        username: SUPER_ADMIN_USERNAME,
        fullName: 'الدعم الفني والإدارة العامة',
        role: 'super_admin',
        permissions: {
          manage_categories: true,
          manage_questions: true,
          approve_questions: true,
          generate_ai: true,
          manage_sources: true,
          manage_scoring: true,
          manage_settings: true,
          view_reports: true,
          manage_security: true,
          manage_users: true,
        },
        biometricEnabled: false,
        authMethod: parsed.authMethod || 'password',
        isProtected: true,
      };
      inMemoryAdminUser = restoredSuperAdmin;
      return restoredSuperAdmin;
    }
  } catch {
    return null;
  }

  return null;
}

export function requireLocalAdminSession(permission?: AdminPermissionKey): AuthSessionUser {
  const user = getLocalAdminSession();
  if (!user) {
    throw new Error('يجب تسجيل الدخول بحساب الإدارة المعتمد لإتمام هذه العملية.');
  }
  const isSuperAdmin =
    user.role === 'super_admin' || user.username.trim().toLowerCase() === SUPER_ADMIN_USERNAME;
  if (isSuperAdmin) return user;

  if (permission && !user.permissions?.[permission]) {
    throw new Error('الحساب الحالي لا يملك صلاحية تنفيذ هذا الإجراء الإداري.');
  }
  return user;
}

export function dispatchQuestionsPurgedEvent(categoryId?: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('abf:questions-purged', {
          detail: { categoryId: categoryId || null },
        })
      );
    }
  } catch {
    // Ignore custom event errors
  }
}

export function dispatchQuestionsAddedEvent(
  categoryId: string,
  questions: any[],
  replace = false
): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('abf:questions-added', {
          detail: { categoryId, questions, replace },
        })
      );
    }
  } catch {
    // Ignore custom event errors
  }
}
