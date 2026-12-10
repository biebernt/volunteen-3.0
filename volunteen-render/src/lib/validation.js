const { z } = require('zod');

const trimmed = (min, max, label) => z.string({ error: `${label} is required.` }).trim()
  .min(min, min <= 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`)
  .max(max, `${label} must be at most ${max} characters.`);
const optionalText = (max, label) => z.string().trim().max(max, `${label} must be at most ${max} characters.`).optional().default('');
const checkbox = z.preprocess((v) => v === 'on' || v === '1' || v === 'true' || v === true, z.boolean());
const localDateTime = (label) => z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, `${label} must be a valid date and time.`);
const optionalId = z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().int().positive().nullable());
const email = z.string().trim().toLowerCase().max(160).email('Enter a valid email address.');
const password = z.string().min(10, 'Password must be at least 10 characters.').max(128)
  .regex(/[A-Za-z]/, 'Password must include a letter.').regex(/\d/, 'Password must include a number.');
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9_.]{3,20}$/, 'Username: 3–20 characters, letters, numbers, _ or . only.');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date.');

const schemas = {
  signup: z.object({
    first_name: trimmed(1, 50, 'First name'),
    last_name: trimmed(1, 50, 'Last name'),
    username,
    email,
    password,
    password_confirm: z.string(),
    birthdate: date,
    location_general: optionalText(80, 'Location'),
    guardian_name: optionalText(100, 'Guardian name'),
    guardian_email: z.union([z.literal(''), email]).optional().default(''),
    guardian_phone: optionalText(30, 'Guardian phone'),
    accept_terms: checkbox.refine((v) => v, 'You must accept the terms and privacy policy.'),
  }).refine((d) => d.password === d.password_confirm, { path: ['password_confirm'], message: 'Passwords do not match.' }),

  login: z.object({ email: z.string().trim().toLowerCase().max(160), password: z.string().max(128) }),

  profile: z.object({
    first_name: trimmed(1, 50, 'First name'),
    last_name: trimmed(1, 50, 'Last name'),
    username,
    bio: optionalText(280, 'Bio'),
    interests: optionalText(200, 'Interests'),
    location_general: optionalText(80, 'Location'),
    preferred_categories: z.preprocess((v) => (v == null ? [] : Array.isArray(v) ? v : [v]), z.array(z.coerce.number().int().positive()).max(6)),
  }),

  password: z.object({ current_password: z.string().max(128), new_password: password, new_password_confirm: z.string() })
    .refine((d) => d.new_password === d.new_password_confirm, { path: ['new_password_confirm'], message: 'Passwords do not match.' }),

  quest: z.object({
    title: trimmed(4, 120, 'Title'),
    summary: trimmed(10, 240, 'Short description'),
    description: trimmed(20, 6000, 'Full description'),
    objectives: optionalText(3000, 'Objectives'),
    tasks: optionalText(3000, 'What volunteers will do'),
    requirements: optionalText(3000, 'Requirements'),
    what_to_bring: optionalText(3000, 'What to bring'),
    safety_info: trimmed(10, 3000, 'Safety information'),
    supervision_info: trimmed(10, 1000, 'Adult supervision details'),
    category_id: z.coerce.number({ error: 'Choose a category.' }).int().positive('Choose a category.'),
    partner_id: optionalId,
    location: trimmed(2, 160, 'Location'),
    format: z.enum(['in_person', 'virtual', 'hybrid']),
    activity_type: z.enum(['field', 'event', 'workshop', 'campaign', 'ongoing']),
    start_at: localDateTime('Start'),
    end_at: localDateTime('End'),
    planned_hours: z.coerce.number().min(0.25, 'Hours must be at least 0.25.').max(24, 'Hours must be 24 or less.'),
    capacity: z.coerce.number().int().min(1, 'Capacity must be at least 1.').max(1000),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    min_age: z.coerce.number().int().min(13, 'Minimum age is 13.').max(99),
    requires_approval: checkbox,
    requires_guardian_consent: checkbox,
    cancel_deadline_hours: z.coerce.number().int().min(0).max(336),
    featured: checkbox,
    remove_cover: checkbox,
  }).refine((d) => d.end_at > d.start_at, { path: ['end_at'], message: 'End must be after start.' }),

  partner: z.object({
    name: trimmed(2, 120, 'Name'),
    description: optionalText(2000, 'Description'),
    contact_name: optionalText(100, 'Contact name'),
    contact_email: z.union([z.literal(''), email]).optional().default(''),
    contact_phone: optionalText(30, 'Phone'),
    website: z.union([z.literal(''), z.string().trim().url('Enter a full URL (https://…)').max(200).refine((u) => /^https?:\/\//.test(u), 'URL must start with http(s)://')]).optional().default(''),
    location: optionalText(160, 'Location'),
    status: z.enum(['prospect', 'active', 'paused', 'ended']),
    remove_logo: checkbox,
  }),

  badge: z.object({
    name: trimmed(2, 60, 'Name'),
    description: trimmed(5, 200, 'Description'),
    icon: z.string().regex(/^[a-z]+$/),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must be a hex value like #FFC21A.'),
    criteria_type: z.enum(['quests_completed', 'distinct_categories', 'category_completed', 'organizer', 'leader', 'returning', 'manual']),
    criteria_value: z.coerce.number().int().min(1).max(100),
    category_id: optionalId,
    active: checkbox,
  }),
};

// Returns { data } or { errors: {field: message}, values }
function validate(schema, body) {
  const r = schemas[schema].safeParse(body || {});
  if (r.success) return { data: r.data };
  const errors = {};
  for (const issue of r.error.issues) {
    const k = issue.path[0] ?? '_';
    if (!errors[k]) errors[k] = issue.message;
  }
  return { errors, values: body || {} };
}

module.exports = { validate, schemas };
