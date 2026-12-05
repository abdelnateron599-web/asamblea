import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { SupabaseService } from '../../core/services/supabase.service';
import { AuthService } from '../../core/services/auth.service';
import { DataService, TallySnapshot } from '../../core/services/data.service';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

@Component({
  selector: 'app-assembly-detail',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="min-h-screen text-gray-800 antialiased flex flex-col animate-fade-in">
      <!-- BEGIN: Main Content Area -->
      <main class="flex-grow w-full px-4 sm:px-6 lg:px-8 py-8" data-purpose="main-content">
        <!-- BEGIN: Assembly Header Info -->
        <div class="mb-8" data-purpose="assembly-header">
          <a class="inline-flex items-center text-sm text-gray-500 hover:text-primary mb-2 transition-colors cursor-pointer" (click)="goBack()">
            <svg class="w-4 h-4 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
              <path d="M10 19l-7-7m0 0l7-7m-7 7h18" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
            </svg>
            Volver
          </a>
          
          <div class="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div>
              <h1 *ngIf="assembly(); else loadingHeader" class="text-2xl font-bold text-gray-900 mb-2">{{ assembly()?.name }}</h1>
              <ng-template #loadingHeader>
                <div class="h-8 w-64 rounded-lg bg-gray-200 animate-pulse mb-2"></div>
              </ng-template>

              <div class="flex items-center gap-6 text-sm text-gray-600">
                <span class="flex items-center gap-1">
                  <svg class="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
                  </svg>
                  Votos registrados: <strong class="text-gray-900 ml-1">{{ tallySnapshot()?.total_votes ?? 0 }}</strong>
                </span>
                <span class="flex items-center gap-1">
                  <svg class="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
                  </svg>
                  Tokens Generados: <strong class="text-gray-900 ml-1">{{ tokensCount() }}</strong>
                </span>
                <button type="button" (click)="refreshTallySnapshot()" [disabled]="tallyLoading()"
                  class="text-primary hover:underline disabled:opacity-50" aria-label="Actualizar resumen de votos">
                  {{ tallyLoading() ? 'Actualizando…' : 'Actualizar resumen' }}
                </button>
              </div>
              <p *ngIf="tallyError()" class="mt-2 text-sm text-red-700" role="status" aria-live="polite">{{ tallyError() }}</p>
              <label *ngIf="assembly()?.estado !== 'cerrada'" class="mt-4 inline-flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
                <input type="checkbox" class="mt-1 accent-blue-700"
                  [checked]="tallySnapshot()?.show_results_while_open ?? false"
                  [disabled]="tallyLoading() || isUpdatingLiveResults()"
                  (change)="toggleLiveResults($event)" />
                <span>
                  <span class="block font-medium">Mostrar resultados por opciÃ³n durante la votaciÃ³n</span>
                  <span class="block text-xs text-gray-500">Desactivado por defecto; mientras estÃ© apagado, la pantalla muestra solo participaciÃ³n.</span>
                </span>
              </label>
            </div>
            
            <div class="flex flex-wrap items-center gap-3">
              <!-- Tool Buttons -->
              <div class="flex items-center gap-2 bg-white rounded-lg p-1 border border-gray-200 shadow-sm">
                <button (click)="exportFormalPDF()" class="p-2 text-gray-500 hover:text-primary hover:bg-blue-50 rounded transition-colors flex items-center gap-1 text-sm font-medium" title="Exportar PDF">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
                  </svg>
                  <span class="hidden lg:inline">PDF</span>
                </button>
                <div class="w-px h-4 bg-gray-300"></div>
                <a [href]="'/qr?assembly=' + assemblyId" target="_blank" class="p-2 text-gray-500 hover:text-primary hover:bg-blue-50 rounded transition-colors flex items-center gap-1 text-sm font-medium" title="Código QR">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
                  </svg>
                  <span class="hidden lg:inline">QR</span>
                </a>
                <div class="w-px h-4 bg-gray-300"></div>
                <a [href]="'/display?assembly=' + assemblyId" target="_blank" class="p-2 text-gray-500 hover:text-primary hover:bg-blue-50 rounded transition-colors flex items-center gap-1 text-sm font-medium" title="Modo Proyector">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
                  </svg>
                  <span class="hidden lg:inline">Proyector</span>
                </a>
              </div>
              
              <button *ngIf="assembly()?.estado !== 'cerrada'" (click)="closeAssembly()" class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-[#5E8B7E] rounded-md hover:bg-[#4b6f65] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#5E8B7E] shadow-sm transition-colors">
                <svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                  <path d="M5 13l4 4L19 7" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
                </svg>
                Finalizar Asamblea
              </button>
            </div>
          </div>
        </div>
        <!-- END: Assembly Header Info -->

        <!-- BEGIN: Dashboard Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6" data-purpose="dashboard-layout">
          <!-- BEGIN: Questions Management Column (Spans 2 cols on lg screens) -->
          <div class="lg:col-span-2 flex flex-col gap-4">
            <div class="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
              
              <!-- Header -->
              <div class="px-6 py-5 border-b border-gray-200 flex items-center justify-between bg-gray-50/50">
                <h2 class="text-lg font-semibold text-gray-800">Gestión de Preguntas</h2>
                <button *ngIf="!isCreatingQuestion() && assembly()?.estado !== 'cerrada'" (click)="isCreatingQuestion.set(true)" class="inline-flex items-center px-4 py-2 bg-primary text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-sm">
                  <svg class="w-4 h-4 mr-1.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 6v6m0 0v6m0-6h6m-6 0H6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>
                  </svg>
                  Nueva Pregunta
                </button>
              </div>

              <!-- Formulario de Creación de Pregunta -->
              <form *ngIf="isCreatingQuestion()" class="p-6 border-b border-gray-200 bg-blue-50/30">
                <div class="mb-4">
                  <h3 class="text-sm font-bold text-gray-800 mb-1">{{ editingQuestionId() ? 'Editar Pregunta' : 'Nueva Pregunta' }}</h3>
                  <p class="text-xs text-gray-500">Configura la pregunta y las opciones de respuesta.</p>
                </div>

                <div class="mb-4">
                  <label class="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wider">Enunciado de la Pregunta</label>
                  <textarea [(ngModel)]="newQuestionEnunciado" name="enunciado" maxlength="5000" class="w-full bg-white border border-gray-300 rounded-lg px-3 py-2 text-gray-800 focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors duration-200" placeholder="Ej: ¿Aprueba usted el presupuesto 2024?" rows="2"></textarea>
                </div>

                <div class="mb-6">
                  <label class="block text-xs font-semibold text-gray-600 mb-2 uppercase tracking-wider">Opciones de Votación</label>
                  <div class="space-y-2">
                    <div *ngFor="let opt of newQuestionOptions(); let i = index; trackBy: trackByIndex" class="flex items-center gap-2 group">
                      <span class="material-symbols-outlined text-gray-400 text-sm cursor-grab">drag_indicator</span>
                      <input [ngModel]="newQuestionOptions()[i]" (ngModelChange)="updateOption(i, $event)" name="opt{{i}}" maxlength="500" class="flex-grow bg-white border border-gray-300 rounded-md px-3 py-2 text-sm text-gray-800 focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all" placeholder="Texto de la opción" type="text" />
                      <button (click)="removeOption(i)" class="text-gray-400 hover:text-red-500 transition-colors p-1" type="button" *ngIf="newQuestionOptions().length > 2">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                      </button>
                    </div>
                  </div>
                  
                  <button (click)="addOption()" [disabled]="newQuestionOptions().length >= 20 || isSavingQuestion()" class="mt-3 text-xs font-medium text-primary hover:text-blue-700 transition-colors flex items-center gap-1 disabled:opacity-50" type="button">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6"></path></svg>
                    Añadir otra opción
                  </button>
                </div>

                <div class="flex justify-end gap-3 pt-4 border-t border-gray-200">
                  <button (click)="cancelCreateQuestion()" class="px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 rounded-md transition-colors" type="button">
                    Cancelar
                  </button>
                  <button (click)="saveNewQuestion()" class="px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-blue-700 shadow-sm transition-all flex items-center gap-2" type="button" [disabled]="isSavingQuestion()">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"></path></svg>
                    {{ isSavingQuestion() ? 'Guardando...' : (editingQuestionId() ? 'Guardar Cambios' : 'Publicar Pregunta') }}
                  </button>
                </div>
              </form>

              <!-- Skeleton loading -->
              <div *ngIf="!assembly()" class="p-6 space-y-4">
                 <div *ngFor="let i of skeletonItems" class="h-24 bg-gray-200 animate-pulse rounded-lg"></div>
              </div>

              <!-- Empty state -->
              <div *ngIf="assembly() && !isCreatingQuestion() && questions().length === 0" class="text-center py-12">
                <svg class="w-12 h-12 mx-auto text-gray-300 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                <p class="text-sm text-gray-500">No hay preguntas creadas.</p>
              </div>

              <!-- Questions List -->
              <div class="p-6 flex flex-col gap-4">
                <div *ngFor="let q of questions()" class="group border border-gray-200 rounded-lg p-5 hover:border-gray-300 hover:shadow-md transition-all relative" [ngClass]="{'bg-white': q.estado !== 'cerrada', 'bg-gray-50 opacity-75': q.estado === 'cerrada'}">
                  <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div class="flex-grow">
                      <div class="flex items-center gap-2 mb-2">
                        
                        <!-- Badges según estado -->
                        <span *ngIf="q.estado === 'activa'" class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 border border-emerald-200">
                          EN VOTACIÓN
                        </span>
                        <span *ngIf="q.estado === 'creada'" class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800 border border-gray-200">
                          CREADA
                        </span>
                        <span *ngIf="q.estado === 'cerrada'" class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 border border-red-200">
                          CERRADA
                        </span>

                        <span *ngIf="q.estado === 'activa'" class="relative flex h-2.5 w-2.5">
                          <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                        </span>

                        <span class="text-xs text-gray-400 ml-2">Orden: {{ q.orden }}</span>
                      </div>
                      
                      <h3 class="text-base font-semibold text-gray-900 mb-1">{{ q.enunciado }}</h3>
                      <p class="text-sm text-gray-500">{{ q.survey_options?.length || 0 }} Opciones</p>
                    </div>

                    <div class="flex flex-wrap items-center gap-2 sm:self-center shrink-0">
                      
                      <button *ngIf="q.estado === 'creada'" (click)="activateQuestion(q.id)" class="inline-flex flex-col items-center justify-center p-2 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md border border-emerald-200 transition-colors w-20">
                        <svg class="w-4 h-4 mb-1 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                        Activar
                      </button>

                      <button *ngIf="q.estado === 'activa'" (click)="closeQuestion(q.id)" class="inline-flex flex-col items-center justify-center p-2 text-xs font-medium text-gray-700 bg-blue-50/50 hover:bg-blue-100 rounded-md border border-blue-100 transition-colors w-24">
                        <svg class="w-4 h-4 mb-1 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z"></path></svg>
                        Cerrar Votación
                      </button>

                      <button *ngIf="q.estado === 'creada'" (click)="editQuestion(q)" class="inline-flex flex-col items-center justify-center p-2 text-xs font-medium text-gray-700 bg-gray-50 hover:bg-gray-100 rounded-md border border-gray-200 transition-colors w-16" title="Editar">
                        <svg class="w-4 h-4 mb-1 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"></path></svg>
                        Editar
                      </button>

                      <button *ngIf="q.estado === 'creada' || q.estado === 'cerrada'" (click)="deleteQuestion(q.id)" class="inline-flex flex-col items-center justify-center p-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md border border-red-100 transition-colors w-16" title="Eliminar">
                        <svg class="w-4 h-4 mb-1 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                        Eliminar
                      </button>

                    </div>
                  </div>
                </div>
              </div>

            </div>
          </div>
          <!-- END: Questions Management Column -->

          <!-- BEGIN: Access & Tools Column -->
          <div class="flex flex-col gap-6">
            <div class="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
              <h2 class="text-lg font-semibold text-gray-800 mb-4 border-b border-gray-100 pb-2">Accesos y Asistentes</h2>
              
              <div class="bg-blue-50/50 rounded-lg p-5 text-center mb-6 border border-blue-100">
                <h3 class="text-lg font-medium text-blue-900 mb-1">Panel de Control de Accesos</h3>
                <p class="text-sm text-blue-700/80">Gestiona los tokens de entrada a la asamblea.</p>
              </div>
              
              <div class="flex flex-col gap-3">
                <button *ngIf="assembly()?.estado !== 'cerrada'" (click)="generateTokens()" class="w-full inline-flex items-center justify-center px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100/80 hover:bg-gray-200 rounded-lg transition-colors border border-gray-200">
                  <svg class="w-4 h-4 mr-2 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z"></path></svg>
                  Generar Tokens
                </button>
                <button *ngIf="assembly()?.estado !== 'cerrada'" (click)="importTokens()" class="w-full inline-flex items-center justify-center px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100/80 hover:bg-gray-200 rounded-lg transition-colors border border-gray-200">
                  <svg class="w-4 h-4 mr-2 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>
                  Importar Tokens
                </button>
                <button (click)="loadTokensList()" class="w-full inline-flex items-center justify-center px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100/80 hover:bg-gray-200 rounded-lg transition-colors border border-gray-200">
                  <svg class="w-4 h-4 mr-2 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 10h16M4 14h16M4 18h16"></path></svg>
                  Ver códigos de esta sesión
                </button>
                <hr class="my-2 border-gray-100" *ngIf="tokensCount() > 0 && assembly()?.estado !== 'cerrada'"/>
                <button *ngIf="tokensCount() > 0 && assembly()?.estado !== 'cerrada'" (click)="deleteAllTokens()" class="w-full inline-flex items-center justify-center px-4 py-2.5 text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors border border-red-100">
                  <svg class="w-4 h-4 mr-2 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                  Revocar códigos sin usar
                </button>
              </div>
              
              <p class="text-xs text-center text-gray-500 mt-6">
                Los asistentes usan estos códigos para acceder de forma anónima.
              </p>
            </div>
          </div>
          <!-- END: Access & Tools Column -->
        </div>
        <!-- END: Dashboard Grid -->

        <!-- Modal Genérico (Confirmaciones y Alertas) -->
        <div *ngIf="modal.isVisible()" class="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-gray-900/50 backdrop-blur-sm animate-fade-in">
          <div class="bg-white rounded-2xl p-6 w-full max-w-md shadow-lg border border-gray-200">
            <h3 class="text-lg font-semibold text-gray-900 mb-2">{{ modal.title() }}</h3>
            <p class="text-sm text-gray-600 mb-6">{{ modal.message() }}</p>
            <div class="flex justify-end gap-3">
              <button *ngIf="modal.type() === 'confirm'" (click)="modal.close()" class="px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
                Cancelar
              </button>
              <button (click)="modal.confirm()" [ngClass]="modal.isDanger() ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-primary text-white hover:bg-blue-700'" class="px-4 py-2 text-sm font-medium rounded-lg shadow-sm transition-colors">
                {{ modal.confirmText() }}
              </button>
            </div>
          </div>
        </div>

        <!-- Modal de Tokens (Generar, Ver e Importar) -->
        <div *ngIf="tokenModal.isVisible()" class="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-gray-900/50 backdrop-blur-sm animate-fade-in">
          <div class="bg-white rounded-2xl p-6 w-full max-w-md shadow-lg border border-gray-200">
            <h3 class="text-lg font-semibold text-gray-900 mb-2">
              {{ tokenModal.mode() === 'generate' ? 'Generar Tokens' : (tokenModal.mode() === 'import' ? 'Importar Tokens' : 'Lista de Tokens') }}
            </h3>
            
            <div *ngIf="tokenModal.mode() === 'generate'">
              <p class="text-sm text-gray-600 mb-4">¿Cuántos códigos de acceso únicos deseas generar automáticamente?</p>
              <input type="number" [(ngModel)]="tokenAmount" class="w-full bg-white border border-gray-300 rounded-lg px-4 py-3 mb-6 text-sm text-gray-900 focus:border-primary focus:ring-1 focus:ring-primary outline-none" placeholder="Ej: 50" min="1" max="1000">
            </div>

            <div *ngIf="tokenModal.mode() === 'import'">
              <p class="text-sm text-gray-600 mb-2">Pega códigos de 20 a 32 letras o números (uno por línea). Usa códigos aleatorios criptográficos.</p>
              <textarea [(ngModel)]="tokenImportText" rows="6" class="w-full bg-white border border-gray-300 rounded-lg px-4 py-3 mb-4 font-mono text-sm text-gray-900 focus:border-primary focus:ring-1 focus:ring-primary outline-none resize-none" placeholder="TOKEN1&#10;TOKEN2&#10;TOKEN3"></textarea>
            </div>

            <div *ngIf="tokenModal.mode() === 'view'">
              <p class="text-sm text-gray-600 mb-4">Códigos generados para acceso:</p>
              <div class="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-60 overflow-y-auto mb-4 p-3 bg-gray-50 rounded-lg border border-gray-200">
                <span *ngFor="let token of tokensArray()" class="font-mono text-xs font-bold bg-white text-gray-800 px-2 py-1.5 rounded-md text-center border border-gray-300 shadow-sm">
                  {{ token }}
                </span>
              </div>
            </div>

            <div class="flex justify-end gap-3">
              <button (click)="tokenModal.close()" class="px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
                Cerrar
              </button>
              <button *ngIf="tokenModal.mode() === 'generate'" (click)="generateTokensConfirm()" class="px-4 py-2 text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-700 rounded-lg shadow-sm transition-colors">
                Generar
              </button>
              <button *ngIf="tokenModal.mode() === 'import'" (click)="importTokensConfirm()" class="px-4 py-2 text-sm font-medium bg-primary text-white hover:bg-blue-700 rounded-lg shadow-sm transition-colors">
                Guardar Tokens
              </button>
              <button *ngIf="tokenModal.mode() === 'view'" (click)="exportTokensExcel()" class="px-4 py-2 text-sm font-medium border border-gray-300 text-primary hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-1">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg>
                Excel
              </button>
              <button *ngIf="tokenModal.mode() === 'view'" (click)="copyTokens()" class="px-4 py-2 text-sm font-medium bg-primary text-white hover:bg-blue-700 rounded-lg shadow-sm transition-colors flex items-center gap-1">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg>
                Copiar
              </button>
            </div>
          </div>
        </div>

      </main>
      <!-- END: Main Content Area -->
    </div>
  `
})
export class AssemblyDetailComponent implements OnInit {
  private supabase = inject(SupabaseService).client;
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);
  private data = inject(DataService);

  assemblyId = '';
  assembly = signal<any>(null);
  questions = signal<any[]>([]);
  tokensCount = signal<number>(0);
  tallySnapshot = signal<TallySnapshot | null>(null);
  tallyLoading = signal(false);
  tallyError = signal('');
  isUpdatingLiveResults = signal(false);

  ngOnInit() {
    this.assemblyId = this.route.snapshot.paramMap.get('id') || '';
    if (this.assemblyId) {
      this.loadAssemblyDetails();
      this.loadQuestions();
      this.countTokens();
      this.refreshTallySnapshot();
    }
  }

  goBack() {
    this.router.navigate(['/admin/dashboard']);
  }

  async logout() {
    await this.auth.signOut();
  }

  async loadAssemblyDetails() {
    const { data } = await this.supabase
      .from('assemblies')
      .select('*')
      .eq('id', this.assemblyId)
      .single();
    this.assembly.set(data);
  }

  async loadQuestions() {
    const { data } = await this.supabase
      .from('survey_questions')
      .select('*, survey_options(*)')
      .eq('assembly_id', this.assemblyId)
      .order('orden', { ascending: true });
    this.questions.set(data || []);
  }

  async countTokens() {
    try {
      this.tokensCount.set(await this.data.countVotingCredentials(this.assemblyId));
    } catch {
      this.tokensCount.set(0);
    }
  }

  async refreshTallySnapshot() {
    if (this.tallyLoading()) return;
    this.tallyLoading.set(true);
    this.tallyError.set('');
    try {
      this.tallySnapshot.set(await this.data.getAssemblySnapshot(this.assemblyId));
    } catch {
      this.tallyError.set('No se pudo actualizar el resumen. Se conserva el último dato recibido.');
    } finally {
      this.tallyLoading.set(false);
    }
  }

  async toggleLiveResults(event: Event): Promise<void> {
    const checkbox = event.target as HTMLInputElement;
    const previous = this.tallySnapshot()?.show_results_while_open ?? false;
    this.isUpdatingLiveResults.set(true);
    try {
      await this.data.setLiveResults(this.assemblyId, checkbox.checked);
      await this.refreshTallySnapshot();
    } catch {
      checkbox.checked = previous;
      this.modal.showAlert('No se guardÃ³ el ajuste', 'No se pudo actualizar la visibilidad. El servidor conserva el ajuste anterior.');
    } finally {
      this.isUpdatingLiveResults.set(false);
    }
  }

  isCreatingQuestion = signal<boolean>(false);
  isSavingQuestion = signal<boolean>(false);
  editingQuestionId = signal<string | null>(null);
  newQuestionEnunciado = '';
  newQuestionOptions = signal<string[]>(['A Favor', 'En Contra', 'Abstención']);

  trackByIndex(index: number): number {
    return index;
  }

  editQuestion(q: any) {
    this.editingQuestionId.set(q.id);
    this.newQuestionEnunciado = q.enunciado;
    this.newQuestionOptions.set(q.survey_options.map((opt: any) => opt.texto_opcion));
    this.isCreatingQuestion.set(true);
  }

  cancelCreateQuestion() {
    this.isCreatingQuestion.set(false);
    this.editingQuestionId.set(null);
    this.newQuestionEnunciado = '';
    this.newQuestionOptions.set(['A Favor', 'En Contra', 'Abstención']);
  }

  updateOption(index: number, value: string) {
    const opts = [...this.newQuestionOptions()];
    opts[index] = value;
    this.newQuestionOptions.set(opts);
  }

  addOption() {
    const opts = [...this.newQuestionOptions()];
    if (opts.length >= 20 || this.isSavingQuestion()) return;
    opts.push('');
    this.newQuestionOptions.set(opts);
  }

  removeOption(index: number) {
    const opts = [...this.newQuestionOptions()];
    if (opts.length > 2) {
      opts.splice(index, 1);
      this.newQuestionOptions.set(opts);
    }
  }

  // --- Sistema de Modales ---
  modal = {
    isVisible: signal(false),
    title: signal(''),
    message: signal(''),
    type: signal<'alert' | 'confirm'>('alert'),
    isDanger: signal(false),
    confirmText: signal('Aceptar'),
    onConfirm: () => {},
    
    showAlert: (title: string, message: string) => {
      this.modal.title.set(title);
      this.modal.message.set(message);
      this.modal.type.set('alert');
      this.modal.isDanger.set(false);
      this.modal.confirmText.set('Aceptar');
      this.modal.onConfirm = () => this.modal.close();
      this.modal.isVisible.set(true);
    },
    
    showConfirm: (title: string, message: string, confirmText: string, isDanger: boolean, onConfirm: () => void) => {
      this.modal.title.set(title);
      this.modal.message.set(message);
      this.modal.type.set('confirm');
      this.modal.isDanger.set(isDanger);
      this.modal.confirmText.set(confirmText);
      this.modal.onConfirm = onConfirm;
      this.modal.isVisible.set(true);
    },

    close: () => {
      this.modal.isVisible.set(false);
    },

    confirm: () => {
      this.modal.onConfirm();
      this.modal.close();
    }
  };

  tokenAmount = 50;
  tokenImportText = '';
  tokensArray = signal<string[]>([]);
  tokenList = signal<string>('');
  tokenModal = {
    isVisible: signal(false),
    mode: signal<'generate'|'view'|'import'>('generate'),
    close: () => this.tokenModal.isVisible.set(false)
  };
  skeletonItems = [1, 2];


  async saveNewQuestion() {
    if (!this.newQuestionEnunciado.trim()) {
      this.modal.showAlert('Datos incompletos', 'Debes escribir el enunciado de la pregunta.');
      return;
    }
    const validOptions = this.newQuestionOptions().map((value) => value.trim()).filter(Boolean);
    if (validOptions.length < 2 || validOptions.length > 20 || validOptions.some((option) => option.length > 500)) {
      this.modal.showAlert('Datos incompletos', 'Usa entre 2 y 20 opciones válidas, con un máximo de 500 caracteres por opción.');
      return;
    }
    this.isSavingQuestion.set(true);
    try {
      await this.data.saveQuestion(this.assemblyId, this.editingQuestionId(), this.newQuestionEnunciado.trim(), validOptions);
      await Promise.all([this.loadQuestions(), this.refreshTallySnapshot()]);
      this.cancelCreateQuestion();
    } catch {
      this.modal.showAlert('Error', 'No se pudo guardar la pregunta y sus opciones. No se guardó parcialmente.');
    } finally {
      this.isSavingQuestion.set(false);
    }
  }


  activateQuestion(questionId: string) {
    this.modal.showConfirm(
      'Activar votación',
      'Esto cerrará la pregunta activa y abrirá esta pregunta para los asistentes. ¿Deseas continuar?',
      'Sí, activar',
      false,
      async () => {
        try {
          await this.data.activateQuestion(this.assemblyId, questionId);
          await Promise.all([this.loadQuestions(), this.refreshTallySnapshot()]);
        } catch {
          this.modal.showAlert('Error', 'No se pudo activar la pregunta. Actualiza el panel y vuelve a intentarlo.');
        }
      },
    );
  }


  closeQuestion(questionId: string) {
    this.modal.showConfirm(
      'Cerrar votación',
      'El cierre se coordina con los envíos pendientes. Los votos confirmados antes del cierre se conservan.',
      'Cerrar votación',
      true,
      async () => {
        try {
          await this.data.closeQuestion(questionId);
          await Promise.all([this.loadQuestions(), this.refreshTallySnapshot()]);
        } catch {
          this.modal.showAlert('Error', 'No se pudo cerrar la pregunta. Actualiza el panel y vuelve a intentarlo.');
        }
      },
    );
  }


  closeAssembly() {
    this.modal.showConfirm(
      'Finalizar asamblea',
      'No se abrirán nuevas preguntas ni se aceptarán nuevos votos. Los registros existentes se conservan.',
      'Finalizar asamblea',
      true,
      async () => {
        try {
          await this.data.closeAssembly(this.assemblyId);
          await Promise.all([this.loadAssemblyDetails(), this.loadQuestions(), this.refreshTallySnapshot()]);
          this.modal.showAlert('Éxito', 'La asamblea ha sido finalizada.');
        } catch {
          this.modal.showAlert('Error', 'No se pudo finalizar la asamblea. Actualiza el panel y vuelve a intentarlo.');
        }
      },
    );
  }


  deleteQuestion(questionId: string) {
    this.modal.showConfirm(
      'Eliminar pregunta',
      'Solo se pueden eliminar preguntas que todavía no tengan votos. Los votos registrados nunca se borran desde esta acción.',
      'Eliminar pregunta',
      true,
      async () => {
        try {
          await this.data.deleteQuestion(questionId);
          await Promise.all([this.loadQuestions(), this.refreshTallySnapshot()]);
          this.modal.showAlert('Éxito', 'La pregunta vacía fue eliminada.');
        } catch {
          this.modal.showAlert('No se puede eliminar', 'La pregunta conserva votos o no se pudo verificar el estado. Los registros se mantienen.');
        }
      },
    );
  }

  importTokens() {
    this.tokenImportText = '';
    this.tokenModal.mode.set('import');
    this.tokenModal.isVisible.set(true);
  }


  async importTokensConfirm() {
    const importedCodes = [...new Set(this.tokenImportText.split(/\r?\n/).map((value) => value.trim().toUpperCase()).filter(Boolean))];
    if (importedCodes.length === 0 || importedCodes.length > 1000 || importedCodes.some((code) => !/^[A-Z0-9]{20,32}$/.test(code))) {
      this.modal.showAlert('Códigos no válidos', 'Usa entre 1 y 1000 códigos únicos, de 20 a 32 letras o números cada uno.');
      return;
    }
    try {
      const acceptedCodes = await this.data.importVotingCodes(this.assemblyId, importedCodes);
      if (acceptedCodes.length === 0) {
        this.modal.showAlert('Aviso', 'Los códigos ya estaban registrados. No se hicieron cambios.');
        return;
      }
      await this.countTokens();
      this.showIssuedCodes(acceptedCodes);
    } catch {
      this.modal.showAlert('Error', 'No se pudieron importar los códigos. No vuelvas a generarlos sin comprobar el contador.');
    }
  }

  generateTokens() {
    this.tokenAmount = 50; // valor por defecto
    this.tokenModal.mode.set('generate');
    this.tokenModal.isVisible.set(true);
  }


  async generateTokensConfirm() {
    const quantity = Number(this.tokenAmount);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      this.modal.showAlert('Cantidad no válida', 'Ingresa un número entre 1 y 1000.');
      return;
    }
    try {
      const issuedCodes = await this.data.issueVotingCodes(this.assemblyId, quantity);
      await this.countTokens();
      this.showIssuedCodes(issuedCodes);
    } catch {
      this.modal.showAlert('Error', 'No se pudieron generar los códigos. Comprueba el contador antes de volver a intentarlo.');
    }
  }

  private showIssuedCodes(codes: string[]) {
    this.tokensArray.set(codes);
    this.tokenList.set(codes.join('\n'));
    this.tokenModal.mode.set('view');
    this.tokenModal.isVisible.set(true);
  }


  async loadTokensList() {
    if (this.tokensArray().length === 0) {
      this.modal.showAlert('Códigos protegidos', 'Los códigos solo se muestran una vez al generarlos o importarlos. No se pueden recuperar de la base de datos.');
      return;
    }
    this.tokenList.set(this.tokensArray().join('\n'));
    this.tokenModal.mode.set('view');
    this.tokenModal.isVisible.set(true);
  }


  async exportTokensExcel() {
    if (this.tokensArray().length === 0) {
      this.modal.showAlert('Sin códigos', 'No hay códigos nuevos en esta sesión para exportar.');
      return;
    }
    const { downloadCsvFile } = await import('../../core/utils/csv');
    const safeName = this.assembly()?.name || 'Asamblea';
    downloadCsvFile('Codigos_' + safeName + '.csv', ['Código de acceso'], this.tokensArray().map((code) => [code]));
  }

  async copyTokens() {
    try {
      await navigator.clipboard.writeText(this.tokenList());
      this.modal.showAlert('Copiado', 'Los tokens han sido copiados al portapapeles.');
    } catch(e) {
      this.modal.showAlert('Error', 'No se pudo copiar automáticamente. Por favor, selecciona y copia el texto manualmente.');
    }
  }


  deleteAllTokens() {
    this.modal.showConfirm(
      'Revocar códigos sin usar',
      'Se revocarán únicamente códigos que aún no hayan sido utilizados. Los derechos consumidos y los votos existentes se conservan.',
      'Revocar sin usar',
      true,
      async () => {
        try {
          const revoked = await this.data.revokeUnusedVotingCodes(this.assemblyId);
          await this.countTokens();
          this.modal.showAlert('Códigos revocados', 'Se revocaron ' + revoked + ' códigos sin usar. Los votos no se modificaron.');
        } catch {
          this.modal.showAlert('Error', 'No se pudieron revocar los códigos sin usar. No se modificaron los votos.');
        }
      },
    );
  }


  async exportDetailedExcel() {
    try {
      const results = await this.data.getAssemblyResults(this.assemblyId);
      const { downloadCsvFile } = await import('../../core/utils/csv');
      const rows = results.flatMap((question) => question.options.map((option) => [
        question.orden,
        question.enunciado,
        question.estado,
        option.texto_opcion,
        option.count,
        option.percentage === null ? '' : option.percentage.toFixed(1) + '%',
        question.total_votes,
      ]));
      downloadCsvFile(
        'Reporte_' + (this.assembly()?.name || 'Asamblea') + '.csv',
        ['Pregunta', 'Enunciado', 'Estado', 'Opción', 'Votos', 'Porcentaje', 'Total de votos'],
        rows,
      );
    } catch {
      this.modal.showAlert('Error', 'No se pudo generar el reporte agregado. No se incluyeron códigos ni votos individuales.');
    }
  }


  async exportFormalPDF() {
    try {
      const results = await this.data.getAssemblyResults(this.assemblyId);
      const byQuestion = new Map(results.map((question) => [question.id, question]));
      const doc = new jsPDF();
      const assemblyName = this.assembly()?.name || 'Asamblea General';
      const dateNow = new Date();
      const dateStr = dateNow.toLocaleDateString();
      const timeStr = dateNow.toLocaleTimeString();
      const centerText = (text: string, y: number) => {
        const textWidth = doc.getStringUnitWidth(text) * doc.getFontSize() / doc.internal.scaleFactor;
        doc.text(text, (doc.internal.pageSize.width - textWidth) / 2, y);
      };

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      centerText('RESUMEN DE VOTACIÓN', 20);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(11);
      doc.text('Asamblea: ' + assemblyName, 14, 35);
      doc.text('Fecha de emisión: ' + dateStr + ' ' + timeStr, 14, 42);
      doc.text('Códigos habilitados: ' + this.tokensCount(), 14, 49);
      doc.text('Los conteos no aplican por sí solos reglas de cuórum o mayoría.', 14, 56);
      doc.line(14, 61, 196, 61);

      let startY = 72;
      for (const question of this.questions()) {
        if (startY > 235) {
          doc.addPage();
          startY = 20;
        }
        const summary = byQuestion.get(question.id);
        const totalVotes = summary?.total_votes ?? 0;
        const optionCounts = new Map((summary?.options ?? []).map((option) => [option.id, option]));

        doc.setFont('helvetica', 'bold');
        doc.text('Pregunta #' + question.orden + ' (' + question.estado + ')', 14, startY);
        doc.setFont('helvetica', 'normal');
        const titleLines = doc.splitTextToSize(question.enunciado, 180);
        doc.text(titleLines, 14, startY + 7);
        startY += titleLines.length * 7 + 13;
        doc.text('Votos registrados: ' + totalVotes, 14, startY);
        startY += 7;

        const rows = (question.survey_options ?? []).map((option: any) => {
          const tally = optionCounts.get(option.id);
          if (question.estado !== 'cerrada' || !tally) return [option.texto_opcion, 'Reservado hasta el cierre', ''];
          const percent = totalVotes > 0 ? ((tally.count / totalVotes) * 100).toFixed(1) + '%' : '0%';
          return [option.texto_opcion, String(tally.count), percent];
        });
        autoTable(doc, {
          startY,
          head: [['Opción', 'Votos', 'Porcentaje']],
          body: rows,
          theme: 'grid',
          headStyles: { fillColor: [50, 50, 50], textColor: [255, 255, 255], fontStyle: 'bold' },
          styles: { fontSize: 10, cellPadding: 3 },
        });
        startY = (doc as any).lastAutoTable.finalY + 8;

        let summaryLabel = 'Resultados por opción disponibles al cierre';
        if (question.estado === 'cerrada') {
          if (totalVotes === 0) {
            summaryLabel = 'Sin votos registrados';
          } else {
            const maxCount = Math.max(...(summary?.options ?? []).map((option) => option.count));
            const leaders = (summary?.options ?? []).filter((option) => option.count === maxCount);
            summaryLabel = leaders.length > 1
              ? 'Empate en el mayor conteo: ' + leaders.map((option) => option.texto_opcion).join(', ')
              : 'Mayor conteo: ' + (leaders[0]?.texto_opcion ?? 'Sin opción');
          }
        }
        doc.setFont('helvetica', 'bold');
        doc.text(summaryLabel, 14, startY);
        doc.setFont('helvetica', 'normal');
        startY += 18;
      }

      if (startY > 245) {
        doc.addPage();
        startY = 20;
      }
      doc.setFontSize(9);
      doc.text('Resumen agregado de registros. La decisión oficial debe aplicar las reglas aprobadas para esta asamblea.', 14, startY);
      doc.text('Identificador del documento: ACTA-' + crypto.randomUUID().slice(0, 8).toUpperCase(), 14, startY + 7);
      doc.save('Resumen_' + assemblyName.replace(/[^a-z0-9]/gi, '_') + '.pdf');
      this.modal.close();
    } catch {
      this.modal.showAlert('Error', 'No se pudo generar el resumen desde los datos agregados.');
    }
  }


}
