ALTER TABLE `families` ADD `deleted_at` text;--> statement-breakpoint
CREATE INDEX `idx_families_deleted` ON `families` (`deleted_at`);--> statement-breakpoint
ALTER TABLE `recurring_payments` ADD `start_date` text DEFAULT '1970-01-01' NOT NULL;--> statement-breakpoint
ALTER TABLE `recurring_payments` ADD `day_of_week` integer;--> statement-breakpoint
ALTER TABLE `recurring_payments` ADD `month_of_year` integer;--> statement-breakpoint
CREATE INDEX `idx_sync_processed_ops_processed` ON `sync_processed_ops` (`processed_at`);--> statement-breakpoint
UPDATE `recurring_payments` SET `frequency` = 'monthly', `day_of_week` = NULL, `month_of_year` = NULL WHERE `frequency` IN ('weekly', 'yearly');--> statement-breakpoint
CREATE UNIQUE INDEX `idx_members_one_owner` ON `members` (`family_id`) WHERE `role` = 'owner' AND `deleted_at` IS NULL;