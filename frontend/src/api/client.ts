import axios from 'axios';

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export const api = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  timeout: 30000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('bs_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export function getSseUrl(path: string): string {
  const token = localStorage.getItem('bs_token') || '';
  const sep = path.includes('?') ? '&' : '?';
  return `${API_BASE_URL}/api${path}${sep}token=${encodeURIComponent(token)}`;
}
