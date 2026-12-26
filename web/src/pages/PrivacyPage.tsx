import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { useTitle } from '../lib/hooks';

/** Says what the app does with people's data. Keep it true: change it with the code it describes. */
export default function PrivacyPage() {
  useTitle('Privacy');
  const { user, providers } = useAuth();
  const others = providers.google || providers.github;
  return (
    <div className="page narrow prose">
      <h1>Privacy</h1>
      <p className="muted">What VizPilot keeps, where it goes, and how to get it back or get rid of it.</p>

      <h2>Without an account</h2>
      <p>
        Your datasets, charts and history are saved in your browser. Clearing this site's data deletes them. The server isn't sent them,
        with one exception: when you message the assistant, the chart, and the file you uploaded for it, go with your message. They are
        saved while the assistant answers and then deleted, from VizPilot and from our assistant service (below). To count your free messages we keep a scrambled form of your
        network address (IP address).
      </p>

      <h2>With an account</h2>
      <ul>
        <li>Your email address, your name, and your password, stored only in a scrambled form that can't be read back.</li>
        <li>The datasets you upload, your charts with their history, your conversations with the assistant, and the charts you publish.</li>
        <li>Where you are signed in: the kind of browser and computer, and when.</li>
        {providers.email && (
          <li>Whether and when your email address was confirmed, and a scrambled form of each confirmation link until it is used or
            runs out after a day. The date it was confirmed is in the copy of your data that you can download.</li>
        )}
        <li>A security log of actions on your account, such as signing in, publishing or deleting: your account's number, the action and
          the time. No names, addresses or content. Entries are kept for up to a year, also after you delete your account.</li>
        {others && <li>If you sign in with Google or GitHub: the number they give your account there, and your verified email address and name.</li>}
      </ul>

      <h2>The assistant</h2>
      <p>
        When you send it a message, your message, earlier messages about that chart, the chart's settings and parts of your data are sent
        to our assistant service and on to an AI model. The parts of your data are column names, summaries, values and figures, and the
        values the chart shows, which can include single rows. Don't send it data you may not share.
      </p>
      <p>
        The model is DeepSeek, reached through Hugging Face and run by Fireworks AI or Cloudflare. Our assistant service keeps a record of
        each message it handles, with its answer, what it read from your chart, what it cost, and your account's number.
      </p>
      <ul>
        <li>With an account, these records are kept until you delete the account. Deleting a chart or a dataset does not remove them.</li>
        <li>Deleting your account removes them at once. If the assistant service can't be reached just then, VizPilot notes your account's
          number and keeps asking while it is in use, until they are gone.</li>
        <li>Without an account, the record of your message is removed right after you get your answer, in the same way.</li>
        <li>What stays: the day's cost, without your account's number, so that the daily limit still holds. And for an hour or more the
          service remembers which number it removed, so that a message still on its way is not saved.</li>
      </ul>

      <h2>Where it is, and who sees it</h2>
      <ul>
        <li>To stop abuse we count requests, with or without an account, against a scrambled form of your network address or account
          number. A count stops mattering within an hour and is then cleared out.{providers.email && ' So that nobody can fill someone’s inbox through VizPilot, emails are also counted against a scrambled form of the address they go to and of the network address that asked, for up to a day.'}</li>
        <li>So that everyone gets some of the assistant, we count the messages sent from an account in a day, against a scrambled
          form of that account number and of your network address. These counts start again at 00:00 UTC, but the old ones are not
          deleted at that moment. They are deleted the next time anyone with an account messages the assistant, which on a quiet
          site can be days later. While a message is being answered, a place is also held for it under the same scrambled forms.
          It is removed when the message is counted. If that fails, it stays until someone with an account messages the assistant
          an hour or more later. Deleting your account does not remove any of these sooner.</li>
        <li>VizPilot runs on Google Cloud. Its database and the assistant service's are hosted by Neon. The database provider may keep
          deleted data for a short time in its own recovery history, from which it could be restored.</li>
        <li>The server's logs hold network addresses, the kind of browser and the pages asked for. They are kept for 30 days.</li>
        <li>The person who runs VizPilot can read what is in the database. Nobody else can see your charts unless you publish them.</li>
        <li>A published chart can be seen by anyone who has its link: a copy of the chart and the values it shows, not the dataset.
          Unpublishing removes it.</li>
        <li>No ads and no tracking or analytics services.</li>
        <li>{providers.email ? 'Email is only sent to confirm your address and to reset a password, through Resend.' : 'VizPilot sends no email.'}</li>
      </ul>

      <h2>Cookies and browser storage</h2>
      <p>
        One cookie keeps you signed in for up to 30 days{others && ', and a short-lived one is used while you sign in or confirm it’s you with Google or GitHub'}.
        Your browser also keeps copies of charts so that they open faster; signing out clears them.
      </p>

      <h2>Your choices</h2>
      <p>
        {user
          ? <>On your <Link to="/account">account page</Link> you can download your data, see where you are signed in, and delete your account{others && ' (without a password, after confirming with Google or GitHub)'}.</>
          : <>With an account, its page lets you download your data, see where you are signed in, and delete the account.</>}
        {' '}Deleting an account removes its datasets, charts, conversations and published links at once, and the assistant service’s records of
        it as described above.
      </p>
    </div>
  );
}
