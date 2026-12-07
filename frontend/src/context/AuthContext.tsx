import React, { createContext, useContext, useState, useEffect } from 'react';
import { User, College } from '../api/types';

interface AuthContextType {
  user: User | null;
  college: College | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (token: string, user: User, college?: College) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(() => {
    const saved = localStorage.getItem('aknu_access_token');
    if (saved && saved.startsWith('mock-')) {
      localStorage.removeItem('aknu_access_token');
      localStorage.removeItem('aknu_user');
      localStorage.removeItem('aknu_college');
      return null;
    }
    return saved;
  });
  const [user, setUser] = useState<User | null>(() => {
    const savedToken = localStorage.getItem('aknu_access_token');
    if (!savedToken || savedToken.startsWith('mock-')) return null;
    const saved = localStorage.getItem('aknu_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [college, setCollege] = useState<College | null>(() => {
    const savedToken = localStorage.getItem('aknu_access_token');
    if (!savedToken || savedToken.startsWith('mock-')) return null;
    const saved = localStorage.getItem('aknu_college');
    return saved ? JSON.parse(saved) : null;
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    setIsLoading(false);
  }, []);

  const login = (newToken: string, newUser: User, newCollege?: College) => {
    setToken(newToken);
    setUser(newUser);
    setCollege(newCollege || null);
    localStorage.setItem('aknu_access_token', newToken);
    localStorage.setItem('aknu_user', JSON.stringify(newUser));
    if (newCollege) {
      localStorage.setItem('aknu_college', JSON.stringify(newCollege));
    } else {
      localStorage.removeItem('aknu_college');
    }
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    setCollege(null);
    localStorage.removeItem('aknu_access_token');
    localStorage.removeItem('aknu_user');
    localStorage.removeItem('aknu_college');
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        college,
        token,
        isAuthenticated: !!(user && token),
        isLoading,
        login,
        logout,
      }}
    >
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
