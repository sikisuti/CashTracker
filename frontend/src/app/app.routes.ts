import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  {
    path: 'home',
    title: 'Kezdőlap',
    loadComponent: () => import('./home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'chart',
    title: 'Egyenleggörbe',
    loadComponent: () =>
      import('./chart/balance-chart.component').then((m) => m.BalanceChartComponent),
  },
  { path: '**', redirectTo: 'home' },
];
