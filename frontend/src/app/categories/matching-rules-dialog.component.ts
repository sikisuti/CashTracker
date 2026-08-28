import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { DataRefreshService } from '../shell/data-refresh.service';
import { Category } from './category.model';
import { CategoryService } from './category.service';
import { MatchingRule } from './matching-rule.model';
import { MatchingRuleService } from './matching-rule.service';

/**
 * The `category_matching_rules` table, as a modal opened from the rail.
 *
 * A modal rather than a page: editing the rules is an errand one arrives at from wherever one
 * happened to notice a miscategorised transaction, and it ends by going back there. It is also the
 * one screen that writes the table, so it owns the reads and the writes both, and hands nothing
 * back to its host but the fact that it was closed.
 *
 * Adding a rule also files the transactions already stored without a category, which the server
 * does in the same request and reports a count of; that count is what the dialog then says.
 */
@Component({
  selector: 'app-matching-rules-dialog',
  templateUrl: './matching-rules-dialog.component.html',
  styleUrl: './matching-rules-dialog.component.css',
})
export class MatchingRulesDialogComponent {
  readonly closed = output<void>();

  private readonly ruleService = inject(MatchingRuleService);
  private readonly categoryService = inject(CategoryService);
  private readonly dataRefresh = inject(DataRefreshService);

  protected readonly rules = signal<MatchingRule[]>([]);
  protected readonly loadingRules = signal(false);
  protected readonly rulesFailed = signal(false);

  protected readonly categories = signal<Category[]>([]);
  protected readonly loadingCategories = signal(false);
  protected readonly categoriesFailed = signal(false);

  protected readonly category = signal('');
  protected readonly keyword = signal('');

  protected readonly adding = signal(false);
  /** Why the last add was refused, in the words the dialog shows; null while nothing was. */
  protected readonly addError = signal<string | null>(null);
  /** What the last add did, once it succeeded -- cleared as soon as the form is touched again. */
  protected readonly addOutcome = signal<string | null>(null);

  /** The rule whose removal is in flight, so only its own row goes quiet. */
  protected readonly removingId = signal<number | null>(null);
  protected readonly removeFailed = signal(false);

  protected readonly complete = computed(() => !!this.category() && !!this.keyword().trim());

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  private ruleRequest: Subscription | null = null;
  private categoryRequest: Subscription | null = null;
  private writeRequest: Subscription | null = null;

  constructor() {
    this.loadRules();
    this.loadCategories();

    // Modal rather than rendered open, so it takes the focus and dims the page behind. Guarded for
    // jsdom's sake, where there is nothing to dim and no focus to take.
    afterNextRender(() => this.dialog()?.nativeElement.showModal?.());

    inject(DestroyRef).onDestroy(() => {
      this.ruleRequest?.unsubscribe();
      this.categoryRequest?.unsubscribe();
      this.writeRequest?.unsubscribe();
    });
  }

  protected loadRules(): void {
    this.loadingRules.set(true);
    this.rulesFailed.set(false);

    this.ruleRequest = this.ruleService.getAll().subscribe({
      next: (rules) => {
        this.rules.set(rules);
        this.loadingRules.set(false);
      },
      error: () => {
        this.rulesFailed.set(true);
        this.loadingRules.set(false);
      },
    });
  }

  protected loadCategories(): void {
    this.loadingCategories.set(true);
    this.categoriesFailed.set(false);

    this.categoryRequest = this.categoryService.getAll().subscribe({
      next: (categories) => {
        this.categories.set(categories);
        this.loadingCategories.set(false);
      },
      error: () => {
        this.categoriesFailed.set(true);
        this.loadingCategories.set(false);
      },
    });
  }

  /** The text an input carries, so no template has to cast the event target itself. */
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  /** Any answer to the previous add stops applying the moment the form is edited again. */
  protected editing(): void {
    this.addError.set(null);
    this.addOutcome.set(null);
  }

  protected close(): void {
    this.closed.emit();
  }

  /**
   * Adds the typed rule, appending it to the end of the list -- which is where the server puts it
   * too, since rules are tried oldest first and this one is the newest.
   *
   * The keyword is cleared on success but the category is not: rules come in runs of several shops
   * under one heading, and re-picking it every time would be the tedious part.
   */
  protected submit(event: Event): void {
    // A real form, for the Enter key and the browser's own validation; the submit itself is ours,
    // so the page is never left.
    event.preventDefault();

    if (!this.complete() || this.adding()) {
      return;
    }

    this.adding.set(true);
    this.addError.set(null);
    this.addOutcome.set(null);

    this.writeRequest = this.ruleService.add(this.category(), this.keyword().trim()).subscribe({
      next: ({ rule, categorised }) => {
        this.adding.set(false);
        this.rules.update((rules) => [...rules, rule]);
        this.keyword.set('');
        this.addOutcome.set(filed(categorised));

        // Only when the rule actually re-filed something: the month list and the day panel show
        // those categories, and a rule that matched nothing changed nothing to reload for.
        if (categorised > 0) {
          this.dataRefresh.refresh();
        }
      },
      error: (failure: unknown) => {
        this.adding.set(false);
        this.addError.set(reason(failure));
      },
    });
  }

  /**
   * Removes a rule. Transactions it filed keep their categories -- the server does not unfile them,
   * since a rule is how a transaction came to be categorised and not a claim kept re-checked.
   */
  protected remove(rule: MatchingRule): void {
    if (this.removingId() !== null) {
      return;
    }

    this.removingId.set(rule.id);
    this.removeFailed.set(false);

    this.writeRequest = this.ruleService.remove(rule.id).subscribe({
      next: () => {
        this.removingId.set(null);
        this.rules.update((rules) => rules.filter((stored) => stored.id !== rule.id));
      },
      error: () => {
        this.removingId.set(null);
        this.removeFailed.set(true);
      },
    });
  }
}

/** What the new rule did to the transactions already stored without a category. */
function filed(categorised: number): string {
  return categorised > 0
    ? `${categorised} besorolatlan tranzakció kapott kategóriát.`
    : 'Nem illeszkedett rá egyetlen besorolatlan tranzakció sem.';
}

/**
 * Why the rule was refused. A rule the table already holds is its own answer (409) and worth saying
 * plainly, since nothing is wrong with what was typed; an unknown category or an empty keyword is a
 * 400 the server explains in its own words, which are not written to be shown, so those get one
 * message of ours.
 */
function reason(failure: unknown): string {
  if (failure instanceof HttpErrorResponse && failure.status === 409) {
    return 'Ez a kulcsszó már szerepel ennél a kategóriánál.';
  }

  return 'A szabály mentése nem sikerült.';
}
