import api from '../lib/api';
import { tokenStorage } from '../lib/tokenStorage';
import type { LoginRequest, LoginResponse, RegisterRequest, UserProfile } from '../types/api';

// Token refresh lives in `lib/api.ts` (`refreshTokens`): it must bypass the `api`
// interceptors, so it is not a method of this service.
export const authService = {
  async login(credentials: LoginRequest): Promise<LoginResponse> {
    const response = await api.post<LoginResponse>('/auth/login', {
      email: credentials.email,
      password: credentials.password,
    });
    return response.data;
  },

  async register(userData: RegisterRequest): Promise<UserProfile> {
    const response = await api.post<UserProfile>('/auth/register', userData);
    return response.data;
  },

  async getCurrentUser(): Promise<UserProfile> {
    const response = await api.get<UserProfile>('/auth/me');
    return response.data;
  },

  async updateCurrentUser(data: { base_currency_id: number }): Promise<UserProfile> {
    const response = await api.patch<UserProfile>('/auth/me', data);
    return response.data;
  },

  logout(): void {
    tokenStorage.clear();
  },
};
