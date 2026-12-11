import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import * as QRCode from 'qrcode';

@Component({
  selector: 'app-qr-view',
  standalone: true,
  imports: [CommonModule],
  template: `
    <main class="flex h-screen min-h-[100svh] w-full flex-col items-center justify-center gap-y-[clamp(0.75rem,2vh,1.25rem)] overflow-hidden bg-surface-bright mesh-bg px-4 py-4 font-body-md text-body-md text-on-surface antialiased">
      <h1 class="shrink-0 text-center font-display-lg font-semibold text-on-surface text-[clamp(2.5rem,4.6vw,4.5rem)] leading-tight text-balance">
        Escanea para votar
      </h1>

      <div class="flex min-h-0 w-full items-center justify-center">
        <div *ngIf="qrDataUrl()" class="aspect-square w-[min(68svh,780px)] max-w-[82vw] overflow-hidden rounded-[28px] bg-white">
          <img [src]="qrDataUrl()" alt="Código QR para ingresar a la votación" decoding="async" fetchpriority="high"
            class="block h-full w-full object-contain">
        </div>
        <div *ngIf="!qrDataUrl()"
          class="flex aspect-square w-[min(68svh,780px)] max-w-[82vw] items-center justify-center overflow-hidden rounded-[28px] bg-white text-on-surface-variant"
          role="status" aria-live="polite">
          <span class="material-symbols-outlined text-5xl" aria-hidden="true">qr_code_2</span>
          <span class="sr-only">Preparando el código QR</span>
        </div>
      </div>

      <p class="flex shrink-0 items-center justify-center gap-2.5 text-center font-body-lg text-body-lg text-on-surface-variant text-[clamp(1.25rem,2vw,1.75rem)] leading-tight">
        <span class="material-symbols-outlined text-[1.1em]" aria-hidden="true">photo_camera</span>
        <span>Abre la cámara de tu celular</span>
      </p>
    </main>
  `
})
export class QrViewComponent implements OnInit {
  private route = inject(ActivatedRoute);
  
  qrDataUrl = signal<string>('');
  assemblyId = '';

  async ngOnInit() {
    this.route.queryParams.subscribe(async params => {
      this.assemblyId = params['assembly'];
      if (this.assemblyId) {
        await this.generateQR();
      }
    });
  }

  async generateQR() {
    const url = new URL('/attendee', window.location.origin);
    url.searchParams.set('assembly', this.assemblyId);
    try {
      this.qrDataUrl.set(await QRCode.toDataURL(url.toString(), {
        width: 1000,
        margin: 4,
        color: {
          dark: '#001A41',
          light: '#FFFFFF'
        }
      }));
    } catch(e) {
      console.error(e);
    }
  }
}
