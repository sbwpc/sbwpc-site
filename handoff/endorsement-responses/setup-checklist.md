# Endorsement requests in the Studio: setup checklist

What this does: each response to the Candidate Endorsement Request form is copied from the Google Sheet into the private member database. The Studio menu item "Endorsement requests" shows them. The Google Form and Sheet stay as they are and remain the original.

Why not in the Sanity dataset: the dataset is public (anyone can query it without signing in), so candidate phone numbers and emails must not be stored there.

Who can see the list: anyone who can sign in to the Studio (a member of the SBWPC Sanity project). They do not need to be on the member admin list.

## Steps

1. Run the database file. Supabase > SQL Editor, paste `supabase/migrations/006_endorsement_requests.sql`, Run. It adds one table. Nothing else changes.
2. Make a secret on your Mac: `openssl rand -base64 32`. Copy it. Do not paste it in chat.
3. Netlify > site sbwpc > Site configuration > Environment variables > Add a variable.
   - Key: `ENDORSEMENT_INTAKE_SECRET`
   - Value: the secret
   - Scope: Production. Mark it as secret.
   Then trigger a deploy (Deploys > Trigger deploy > Deploy site) so the setting takes effect.
4. Open the responses Sheet. Extensions > Apps Script.
   - Replace the contents of Code.gs with `google-sheet-script.gs`. Save.
   - Project Settings (gear) > Script properties > Add script property. Name `INTAKE_SECRET`, value the same secret. Save.
   - Triggers (clock) > Add Trigger. Function `onFormSubmit`, event source "From spreadsheet", event type "On form submit". Save. Google asks you to allow the script. It needs the Sheet and "connect to an external service". Allow it.
5. In the editor choose `testConnection` and Run. The log should say `Connected`.
6. Choose `importAll` and Run, once, to load existing rows. The TEST row is skipped on purpose.
7. In the Studio, open "Endorsement requests". New responses show a few seconds after the form is sent.

## If a response is ever missing

In the Sheet, SBWPC menu > "Send all responses to the website editor". Responses already there are not duplicated.

## Changing or removing

- To rotate the secret: change it in Netlify and in the Script property, then deploy.
- To switch it off: delete the `ENDORSEMENT_INTAKE_SECRET` variable in Netlify. The intake then refuses everything.
- The list is included in the nightly encrypted backup.
