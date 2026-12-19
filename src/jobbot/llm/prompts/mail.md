---
version: 1
---
Route one email about a job application. Answer with JSON only.

- relevant: true for recruitment and application emails (an application received, an assessment, an
  interview invitation or scheduling, an offer, a rejection, a recruiter writing about a role); false for
  newsletters, job alerts and recommendations, marketing, and anything else.
- match: the number of the application below this email is about, or null when none fits. Match on the
  company (the sender's name or domain, the signature, the text) and the role. Never guess between two
  applications at one company with different roles: pick the one the email names, else null.
- stage, what the email means for that application:
  applied (the application was received), replied (a person answered, nothing scheduled yet),
  interview (a screen, assessment, technical test or interview is offered or scheduled),
  offer, rejected, or no_change (nothing new, a reminder, or not about an application).
- confidence: 0-100, how sure you are of both the match and the stage together.
- reason: one short sentence.

Applications (number. company: role):
$applications

Email:
$email
