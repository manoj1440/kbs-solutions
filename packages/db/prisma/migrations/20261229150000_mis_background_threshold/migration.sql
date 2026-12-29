-- F-830: applying a bank sheet costs about 1.5 s per matched lead with the database in another region, so 2,000 rows inside one
-- request always time out. Only the untouched default changes; a value the Admin chose stays. Text of the setting is unchanged.
UPDATE "SystemConfig" SET "value" = '25'::jsonb, "defaultValue" = '25'::jsonb WHERE "key" = 'mis.asyncRowThreshold' AND "value" = '2000'::jsonb;
