import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import * as QRCode from 'qrcode';

@Component({
  selector: 'app-qr-view',
  standalone: true,
  imports: [CommonModule],
  template: `
    <main class="relative h-screen min-h-[100svh] w-full overflow-hidden bg-surface-bright font-body-md text-body-md text-on-surface antialiased">
      <h1 class="absolute inset-x-4 top-[clamp(1.25rem,4vh,2.75rem)] text-center font-display-lg text-on-surface text-[clamp(2.5rem,4.6vw,4.5rem)] leading-tight text-balance">
        Escanea para votar
      </h1>

      <img *ngIf="qrDataUrl()" [src]="qrDataUrl()" alt="Código QR para ingresar a la votación"
        decoding="async" fetchpriority="high"
        class="absolute left-1/2 top-1/2 block aspect-square w-[min(72vmin,780px)] max-w-[82vw] max-h-[68svh] -translate-x-1/2 -translate-y-1/2 object-contain">
      <div *ngIf="!qrDataUrl()"
        class="absolute left-1/2 top-1/2 flex aspect-square w-[min(72vmin,780px)] max-w-[82vw] max-h-[68svh] -translate-x-1/2 -translate-y-1/2 items-center justify-center text-on-surface-variant"
        role="status" aria-live="polite">
        <span class="material-symbols-outlined text-5xl" aria-hidden="true">qr_code_2</span>
        <span class="sr-only">Preparando el código QR</span>
      </div>

      <p class="absolute inset-x-4 bottom-[clamp(1.25rem,4vh,2.75rem)] flex items-center justify-center gap-2.5 text-center font-body-lg text-body-lg text-on-surface-variant text-[clamp(1.05rem,1.6vw,1.4rem)]">
        <span class="material-symbols-outlined text-[1.2em]" aria-hidden="true">photo_camera</span>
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
