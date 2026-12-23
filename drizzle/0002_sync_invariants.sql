-- Database-level last-resort guards for concurrent offline sync pushes.
-- The application layer returns per-operation rejections; these triggers also
-- protect invariants if two pushes race with the same prefetched snapshot.

CREATE TRIGGER `trg_debt_payment_insert_guard`
BEFORE INSERT ON `debt_payments`
FOR EACH ROW
WHEN NEW.`deleted_at` IS NULL
BEGIN
  SELECT CASE
    WHEN (
      SELECT COALESCE(SUM(`applied_parent_amount_minor`), 0)
      FROM `debt_payments`
      WHERE `family_id` = NEW.`family_id`
        AND `debt_id` = NEW.`debt_id`
        AND `deleted_at` IS NULL
    ) + NEW.`applied_parent_amount_minor` > (
      SELECT `total_amount_minor` FROM `debts`
      WHERE `id` = NEW.`debt_id` AND `family_id` = NEW.`family_id`
    )
    THEN RAISE(ABORT, 'debt_overpayment')
  END;
END;

CREATE TRIGGER `trg_debt_payment_update_guard`
BEFORE UPDATE ON `debt_payments`
FOR EACH ROW
WHEN NEW.`deleted_at` IS NULL
BEGIN
  SELECT CASE
    WHEN (
      SELECT COALESCE(SUM(`applied_parent_amount_minor`), 0)
      FROM `debt_payments`
      WHERE `family_id` = NEW.`family_id`
        AND `debt_id` = NEW.`debt_id`
        AND `deleted_at` IS NULL
        AND `id` <> OLD.`id`
    ) + NEW.`applied_parent_amount_minor` > (
      SELECT `total_amount_minor` FROM `debts`
      WHERE `id` = NEW.`debt_id` AND `family_id` = NEW.`family_id`
    )
    THEN RAISE(ABORT, 'debt_overpayment')
  END;
END;

CREATE TRIGGER `trg_debt_total_guard`
BEFORE UPDATE ON `debts`
FOR EACH ROW
WHEN NEW.`total_amount_minor` < (
  SELECT COALESCE(SUM(`applied_parent_amount_minor`), 0)
  FROM `debt_payments`
  WHERE `family_id` = NEW.`family_id`
    AND `debt_id` = NEW.`id`
    AND `deleted_at` IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'debt_total_below_paid');
END;

CREATE TRIGGER `trg_goal_contribution_insert_guard`
BEFORE INSERT ON `goal_contributions`
FOR EACH ROW
WHEN NEW.`deleted_at` IS NULL
BEGIN
  SELECT CASE
    WHEN (
      SELECT COALESCE(SUM(
        CASE WHEN `direction` = 'deposit' THEN `applied_parent_amount_minor` ELSE -`applied_parent_amount_minor` END
      ), 0)
      FROM `goal_contributions`
      WHERE `family_id` = NEW.`family_id`
        AND `goal_id` = NEW.`goal_id`
        AND `deleted_at` IS NULL
    ) + (CASE WHEN NEW.`direction` = 'deposit' THEN NEW.`applied_parent_amount_minor` ELSE -NEW.`applied_parent_amount_minor` END) < 0
    THEN RAISE(ABORT, 'goal_overwithdraw')
  END;
END;

CREATE TRIGGER `trg_goal_contribution_update_guard`
BEFORE UPDATE ON `goal_contributions`
FOR EACH ROW
WHEN NEW.`deleted_at` IS NULL
BEGIN
  SELECT CASE
    WHEN (
      SELECT COALESCE(SUM(
        CASE WHEN `direction` = 'deposit' THEN `applied_parent_amount_minor` ELSE -`applied_parent_amount_minor` END
      ), 0)
      FROM `goal_contributions`
      WHERE `family_id` = NEW.`family_id`
        AND `goal_id` = NEW.`goal_id`
        AND `deleted_at` IS NULL
        AND `id` <> OLD.`id`
    ) + (CASE WHEN NEW.`direction` = 'deposit' THEN NEW.`applied_parent_amount_minor` ELSE -NEW.`applied_parent_amount_minor` END) < 0
    THEN RAISE(ABORT, 'goal_overwithdraw')
  END;
END;
