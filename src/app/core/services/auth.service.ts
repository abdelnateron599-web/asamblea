import { Injectable, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { SupabaseService } from './supabase.service';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly supabaseService = inject(SupabaseService);
  private readonly router = inject(Router);

  readonly user = this.supabaseService.user;
  readonly isAuthenticated = computed(() => !!this.user());

  async signInAdmin(email: string, password: string) {
    const { data, error } = await this.supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }

  async isAuthorizedAdministrator(): Promise<boolean> {
    const { data, error } = await this.supabase.rpc('app_is_admin');
    return !error && data === true;
  }

  async signOut(): Promise<void> {
    await this.supabase.auth.signOut();
    await this.router.navigate(['/admin/login']);
  }
}
