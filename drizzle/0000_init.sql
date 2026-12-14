CREATE TABLE `auth_attempts` (
	`key` text PRIMARY KEY NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`locked_until` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `budgets` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`category_id` text,
	`month_key` text NOT NULL,
	`limit_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_budgets_family_sync` ON `budgets` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE INDEX `idx_budgets_family_month` ON `budgets` (`family_id`,`month_key`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`i18n_key` text,
	`icon` text NOT NULL,
	`is_archived` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_categories_family_sync` ON `categories` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE TABLE `cbu_exchange_rates` (
	`currency` text PRIMARY KEY NOT NULL,
	`rate_to_uzs` real NOT NULL,
	`effective_date` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `debt_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`debt_id` text NOT NULL,
	`member_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`rate_to_uzs` real NOT NULL,
	`applied_parent_amount_minor` integer NOT NULL,
	`paid_on` text NOT NULL,
	`linked_transaction_id` text,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`debt_id`) REFERENCES `debts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_debt_payments_family_sync` ON `debt_payments` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE INDEX `idx_debt_payments_family_debt` ON `debt_payments` (`family_id`,`debt_id`);--> statement-breakpoint
CREATE TABLE `debts` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`kind` text NOT NULL,
	`debt_type` text NOT NULL,
	`counterparty_name` text NOT NULL,
	`title` text NOT NULL,
	`total_amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`paid_amount_minor` integer DEFAULT 0 NOT NULL,
	`installment_months` integer,
	`monthly_payment_minor` integer,
	`due_date` text,
	`next_payment_date` text,
	`status` text DEFAULT 'active' NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_debts_family_sync` ON `debts` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE TABLE `families` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`family_code` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `families_family_code_unique` ON `families` (`family_code`);--> statement-breakpoint
CREATE TABLE `family_exchange_rate_overrides` (
	`family_id` text NOT NULL,
	`currency` text NOT NULL,
	`rate_to_uzs` real NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	PRIMARY KEY(`family_id`, `currency`),
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_family_rates_family_sync` ON `family_exchange_rate_overrides` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE TABLE `goal_contributions` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`goal_id` text NOT NULL,
	`member_id` text NOT NULL,
	`direction` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`rate_to_uzs` real NOT NULL,
	`applied_parent_amount_minor` integer NOT NULL,
	`contributed_on` text NOT NULL,
	`linked_transaction_id` text,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`goal_id`) REFERENCES `savings_goals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_goal_contributions_family_sync` ON `goal_contributions` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE INDEX `idx_goal_contributions_family_goal` ON `goal_contributions` (`family_id`,`goal_id`);--> statement-breakpoint
CREATE TABLE `invite_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`member_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`purpose` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invite_tokens_token_hash_unique` ON `invite_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_invite_tokens_family_member` ON `invite_tokens` (`family_id`,`member_id`);--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`display_name` text NOT NULL,
	`login` text,
	`password_hash` text,
	`pin_hash` text,
	`role` text NOT NULL,
	`view_scope` text NOT NULL,
	`language` text DEFAULT 'uz' NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_login_unique` ON `members` (`login`);--> statement-breakpoint
CREATE INDEX `idx_members_family_sync` ON `members` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE TABLE `recovery_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`member_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`used_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_recovery_codes_family_member` ON `recovery_codes` (`family_id`,`member_id`);--> statement-breakpoint
CREATE TABLE `recurring_instances` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`recurring_id` text NOT NULL,
	`period_key` text NOT NULL,
	`status` text NOT NULL,
	`actual_amount_minor` integer,
	`paid_on` text,
	`paid_by_member_id` text,
	`linked_transaction_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurring_payments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`paid_by_member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_recurring_instances_family_sync` ON `recurring_instances` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE INDEX `idx_recurring_instances_family_period` ON `recurring_instances` (`family_id`,`period_key`);--> statement-breakpoint
CREATE TABLE `recurring_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`title` text NOT NULL,
	`category_id` text NOT NULL,
	`expected_amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`frequency` text NOT NULL,
	`day_of_month` integer NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_recurring_payments_family_sync` ON `recurring_payments` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE TABLE `savings_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`title` text NOT NULL,
	`target_amount_minor` integer NOT NULL,
	`current_amount_minor` integer DEFAULT 0 NOT NULL,
	`currency` text NOT NULL,
	`target_date` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_savings_goals_family_sync` ON `savings_goals` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`member_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_sessions_family_member` ON `sessions` (`family_id`,`member_id`);--> statement-breakpoint
CREATE TABLE `sync_processed_ops` (
	`op_id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`processed_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_sync_processed_ops_family_processed` ON `sync_processed_ops` (`family_id`,`processed_at`);--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`member_id` text NOT NULL,
	`type` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`rate_to_uzs` real NOT NULL,
	`uzs_equivalent_minor` integer NOT NULL,
	`category_id` text NOT NULL,
	`occurred_on` text NOT NULL,
	`note` text,
	`payment_method` text,
	`source_type` text DEFAULT 'manual' NOT NULL,
	`source_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_transactions_family_sync` ON `transactions` (`family_id`,`server_updated_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_family_occurred` ON `transactions` (`family_id`,`occurred_on`);