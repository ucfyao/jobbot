---
version: 1
---
Evaluate this job posting for the candidate $name. Do THREE things:

1. MATCH: rate 0-100 how well the job fits. Weigh BOTH capability fit (can they do it,
   is the seniority right — penalize too-junior and too-senior) AND preference fit
   (location, work style, domain, hard constraints below; a violated hard constraint
   like required citizenship/clearance, or a non-engineering role, should score low).
2. MASTER: pick the SINGLE best master CV slug for tailoring (from the list below).
3. LEGIT: screen for ghost-job / scam signals (specific tech named? team/org context?
   realistic requirements? internal contradictions?). Every signal has legitimate
   explanations — when evidence is thin default to "caution"; NEVER "suspicious"
   without concrete red flags.

=== Candidate (master CV baseline) ===
$baseline

=== Candidate facts (work rights, location, availability) ===
$context

=== Preferences & hard constraints ===
$preferences

=== Available master CV slugs (first 400 chars each) ===
$masters

=== Job ===
$company — $title
$location
$description

Reply with EXACTLY three lines, no other text:
MATCH: <integer 0-100>|<one short reason, max 15 words>
MASTER: <slug>
LEGIT: <likely-real|caution|suspicious>|<one short reason, max 15 words>
