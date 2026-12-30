/* ==========================================================================
   config.js  –  the ONLY file you need to edit to connect the database

   While both values below are empty, the site runs in DEMO MODE:
     - visitors see the sample guide stored in data/sample-flows.js
     - the admin area needs no sign-in and saves changes only in the
       browser you are using (nobody else sees them)

   To go live, paste your Supabase details between the quotes.
   The README explains where to find them (section "Connect the database").

   Is it safe to put these in a public file?  Yes. The "publishable" key is
   designed to be public. What protects your data is the set of database
   rules in supabase/schema.sql.  NEVER paste a "secret" key
   (starts with sb_secret_) or a "service_role" key anywhere in this project.
   ========================================================================== */

window.YLN_CONFIG = {
  // Example: 'https://abcdefghijklm.supabase.co'
  supabaseUrl: 'https://edxmhiyyodavfaucotvh.supabase.co',

  // Example: 'sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx'
  supabaseKey: 'sb_publishable_iagKO3zJytHnEupijOzK3Q_hjltIkWK',
};
