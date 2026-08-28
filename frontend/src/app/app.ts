import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SidebarComponent } from './shell/sidebar.component';
import { ToastStackComponent } from './shell/toast-stack.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, SidebarComponent, ToastStackComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {}
