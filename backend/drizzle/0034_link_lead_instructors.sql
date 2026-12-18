-- Courses named an active teacher as lead instructor without giving them the course. Link each one whose name matches exactly one active teacher.
INSERT INTO "lms"."course_teachers" ("course_id", "teacher_id")
SELECT c."id", (array_agg(u."id"))[1]
FROM "lms"."courses" c
JOIN "lms"."users" u ON u."role" = 'Teacher' AND u."disabled_at" IS NULL AND lower(btrim(u."full_name")) = lower(btrim(c."instructor"))
WHERE c."deleted_at" IS NULL
GROUP BY c."id"
HAVING count(*) = 1
ON CONFLICT DO NOTHING;
