-- Smart reminders: add pre-class schedule reminders, monthly tuition reminders, and daily toggle.
ALTER TABLE push_subscriptions ADD COLUMN daily_reminder INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_subscriptions ADD COLUMN class_reminder INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_subscriptions ADD COLUMN class_lead_minutes INTEGER NOT NULL DEFAULT 30;
ALTER TABLE push_subscriptions ADD COLUMN tuition_reminder INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_subscriptions ADD COLUMN tuition_day INTEGER NOT NULL DEFAULT 28;
ALTER TABLE push_subscriptions ADD COLUMN last_class_sent_key TEXT;
ALTER TABLE push_subscriptions ADD COLUMN last_tuition_sent_month TEXT;
