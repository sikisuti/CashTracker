import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, effect, inject, signal } from '@angular/core';
import { FORMATS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { Transaction } from './transaction.model';
import { TransactionService } from './transaction.service';

@Component({
  selector: 'app-transaction-list',
  imports: [CurrencyPipe, DatePipe],
  templateUrl: './transaction-list.component.html',
})
export class TransactionListComponent {
  protected readonly formats = FORMATS;

  private readonly transactionService = inject(TransactionService);
  private readonly dataRefresh = inject(DataRefreshService);

  protected readonly transactions = signal<Transaction[]>([]);

  constructor() {
    // Loads on creation and again after an import, which is the one thing that adds rows here.
    effect(() => {
      this.dataRefresh.revision();
      this.transactionService.getAll().subscribe((data) => this.transactions.set(data));
    });
  }
}
