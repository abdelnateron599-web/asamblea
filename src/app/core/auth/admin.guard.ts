import { inject, Injector } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router } from '@angular/router';

async function authorizeAdmin() {
  const injector = inject(Injector);
  const router = inject(Router);
  const { SupabaseService } = await import('../services/supabase.service');
  const client = injector.get(SupabaseService).client;
  const { data, error } = await client.auth.getSession();

  if (error || !data.session) return router.createUrlTree(['/admin/login']);

  const { data: allowed, error: roleError } = await client.rpc('app_is_admin');
  if (roleError || allowed !== true) {
    return router.createUrlTree(['/admin/login'], { queryParams: { unauthorized: '1' } });
  }
  return true;
}

export const adminGuard: CanActivateFn = () => authorizeAdmin();

export const adminChildGuard: CanActivateChildFn = (childRoute) => {
  if (childRoute.routeConfig?.path === 'login') return true;
  return authorizeAdmin();
};
