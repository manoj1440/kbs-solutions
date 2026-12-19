-- F-826 (owner decision 2026-12-19): only the Admin panel mentions MIS. Rewords messages stored before that; what they
-- report (lead, fields, bank values) is unchanged. Text only, safe to run again. Batch results (MIS_IMPORT_RESULT) are
-- the Admin's own and stay as they are.
UPDATE "Notification"
SET "title" = 'Bank status updated',
    "body" = regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace("body", '^(KBS-L-\S+) matched in bank MIS \(batch [^)]*\)', 'Bank status updated for \1'),
          '^Bank MIS updated (KBS-L-\S+) \(batch [^)]*\)', 'Bank status updated for \1'),
        'matched in bank MIS \(MIS [^)]*\)\.$', 'the bank has the application.'),
      ' \(MIS KBS-M-[^)]*\)\.$', '.')
WHERE "kind" IN ('MIS_MATCHED', 'MIS_CHANGED');

UPDATE "Notification"
SET "body" = replace("body", 'Bank status appears only after the bank MIS upload.', 'The bank status appears here once the bank reports it.')
WHERE "kind" = 'LEAD_CREATED';

UPDATE "PayoutEntitlement"
SET "reviewReason" = replace("reviewReason", 'MIS now reports cardActivationStatus = ', 'Bank now reports card activation = ')
WHERE "reviewReason" LIKE '%MIS now reports%';

-- the same words the code compares with, so re-reading an unchanged report does not raise a second exception
UPDATE "PayoutEntitlementEvent"
SET "reason" = replace(replace(replace("reason",
      'MIS now reports cardActivationStatus = ', 'Bank now reports card activation = '),
      'MIS again reports', 'Bank again reports'),
      'under review after a bank MIS correction', 'under review because the bank changed the card status')
WHERE "reason" LIKE '%MIS%';
