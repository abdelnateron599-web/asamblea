import { Injectable, OnDestroy, signal } from '@angular/core';
import { createClient, Session, SupabaseClient, User } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class SupabaseService implements OnDestroy {
  private readonly supabase: SupabaseClient;
  private readonly authSubscription;

  readonly session = signal<Session | null>(null);
  readonly user = signal<User | null>(null);

  constructor() {
    if (!environment.supabaseUrl || !environment.supabaseAnonKey) {
      throw new Error('Falta configurar la URL y la clave pública de Supabase.');
    }

    this.supabase = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    });

    void this.supabase.auth.getSession()
      .then(({ data: { session }, error }) => {
        if (error) return;
        this.session.set(session);
        this.user.set(session?.user ?? null);
      })
      .catch(() => undefined);

    const { data } = this.supabase.auth.onAuthStateChange((_event, session) => {
      this.session.set(session);
      this.user.set(session?.user ?? null);
    });
    this.authSubscription = data.subscription;
  }

  get client(): SupabaseClient {
    return this.supabase;
  }

  ngOnDestroy(): void {
    this.authSubscription.unsubscribe();
  }
}
