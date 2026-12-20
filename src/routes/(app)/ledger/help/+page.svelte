<!-- How to use the money tracking day to day, for someone who doesn't code. Plain HTML on purpose: one
     static page doesn't need a markdown renderer. Keep it short and in the words the screens use. -->
<section class="section">
  <div class="container is-fluid">
    <div class="content help">
      <h1 class="title is-4">Money tracking: how to use it</h1>
      <p>
        Everything you spend or receive ends up here in Paisa. Most of it arrives on its own from
        bank SMS and statement emails. Your job is to answer a few questions now and then.
      </p>

      <h2 class="title is-5">Every day: the phone notifications</h2>
      <p>When a bank SMS arrives, a notification follows:</p>
      <ul>
        <li>
          <b>"Spent ₹450 · Swiggy" with buttons.</b> Tap the category it belongs to (Food, Groceries,
          …). Done. After you pick the same category for the same shop twice, it is picked automatically
          from then on.
        </li>
        <li>
          <b>A quiet one with a ✅.</b> It was filed automatically. If the category is wrong, tap
          <b>Wrong category</b> and pick again.
        </li>
        <li>
          <b>"Split: Sanika, Trisha".</b> Tap it if you shared the bill equally with the same people
          as last time.
        </li>
        <li>
          <b>"New bank? XXXXXX".</b> A message about money came from a sender the system doesn't
          know. Open
          <a href="/ledger/review">Ledger → Review</a> and answer <b>Yes, my bank</b> or
          <b>No, don't ask again</b>.
        </li>
        <li>
          <b>"Unreported spend ₹…".</b> Your bank balance shows money that no SMS explained. Pick what
          it was.
        </li>
      </ul>
      <p>Nothing is lost if you ignore a notification: everything waits in Review.</p>

      <h2 class="title is-5">Once a week: the Review page</h2>
      <p>
        <a href="/ledger/review">Ledger → Review</a> lists what needs a category. Rows with the same
        shop are grouped.
      </p>
      <ul>
        <li>
          Tap one of the suggested categories and it's saved, or pick another and press <b>Save</b>.
          Keep <b>Learn</b> ticked so it's automatic next time. Wrong tap? Press <b>Change</b>.
        </li>
        <li>
          <b>Edit</b> changes anything about one payment: category, name, amount, date, and who
          shares it (they owe you their part). One <b>Save</b> for all of it. <b>Remove</b> is for one
          that didn't really happen (a cancelled ride, a test).
        </li>
        <li>
          A card the system doesn't know yet: pick which account it is and press <b
            >Save &amp; import</b
          >.
        </li>
        <li>
          A message it couldn't read: press <b>Enter it</b>, check the amount and date, pick the
          account and shop.
        </li>
        <li><b>Find &amp; edit</b> finds any old entry to change it.</li>
        <li>
          <b>All pending in Bulk Edit</b> shows every unconfirmed entry: tick several and change them
          together.
        </li>
      </ul>

      <h2 class="title is-5">Cash, and bills someone else paid</h2>
      <p>The bank can't report these. On the Review page, press <b>Add a payment</b>:</p>
      <ul>
        <li>
          <b>I paid cash</b>: the amount, what it was, a category. Tick <b>Split</b> if it was shared.
        </li>
        <li>
          <b>I got cash</b>: pick the person who gave it, and it settles what they owe you. For
          anything else (a gift, something you sold), pick a category.
        </li>
        <li>
          <b>Someone else paid</b>: enter the bill and who paid. Only your share is recorded, as
          money you owe them. Paying them back later clears it.
        </li>
      </ul>

      <h2 class="title is-5">Every month</h2>
      <ul>
        <li>
          <b>Payslip.</b> Forward the payslip email from the office to Gmail with "payslip" in the
          subject; it is read the next morning. Or download the PDF and use
          <a href="/ledger/review">Review → Upload payslip</a>. Your salary then shows the full
          amount before PF and tax.
        </li>
        <li>
          <b>Statements</b> arrive by email and are imported every morning on their own. They
          confirm the SMS entries and add anything the SMS missed. One whose balance doesn't match
          the ledger waits in <a href="/ledger/review">Review</a> with the reason: fix it, then
          press
          <b>Retry</b>. If one never arrives by email, download the PDF and use
          <b>Review → Upload statement</b>; it works out which bank it is from. A statement whose
          password isn't saved yet (a new card, a changed format) waits in Review with a box for the
          password; type it once and it is kept for next month.
        </li>
        <li>
          <b>Sunday digest</b>: a weekly summary on the phone (spending against budget, card bills
          due, goals). On the 1st, a <b>scorecard</b> for the month before: earned, spent, saved, each
          budget and the biggest categories.
        </li>
      </ul>

      <h2 class="title is-5">Changing how things are filed</h2>
      <p><a href="/ledger/rules">Ledger → Rules</a>:</p>
      <ul>
        <li>
          <b>Rules</b> decide categories from the shop name or message. <b>Try a message</b> shows which
          rule would apply. Rules are checked top to bottom; the first match wins.
        </li>
        <li>
          <b>Bank &amp; card accounts</b>: which account each card or bank number belongs to. A new
          card goes here.
        </li>
        <li>
          <b>Bank SMS senders</b>: the sender names whose SMS are read (e.g. HDFCBK).
          <b>Not banks</b>: names never to ask about.
        </li>
      </ul>

      <h2 class="title is-5">Budgets, goals, cards</h2>
      <ul>
        <li>
          <a href="/expense/budget">Budget</a> → <b>Set a budget</b>: a monthly amount per category.
          Each spend's phone notification shows how much of it is used this month, and pops up when
          a spend crosses 80% or 100%.
        </li>
        <li>
          <a href="/more/goals">More → Goals</a>: savings goals (e.g. an emergency fund); their
          progress is in the digest.
        </li>
        <li>
          Credit cards (statement day, due day) are in
          <a href="/more/config">More → Configuration</a> → Credit Cards; the phone reminds you of a
          bill 3 days before it's due and on the day, and the digest lists the week's bills.
        </li>
      </ul>

      <h2 class="title is-5">When something looks wrong</h2>
      <ul>
        <li>
          <a href="/more/doctor">More → Doctor</a> lists possible mistakes. Refunds and reversals
          show up there too; press <b>It's fine for …</b> to stop seeing ones you checked. Undo that
          in
          <a href="/more/config">More → Configuration</a> → Doctor Ignore.
        </li>
        <li>
          Fixing an entry by hand: <a href="/ledger/editor">Ledger → Editor</a>. Prefer Review or
          Bulk Edit; they can't break the file.
        </li>
        <li>
          Every change is saved with history (<a href="/more/history">More → History</a>) and copied
          to GitHub, so nothing is lost for good.
        </li>
      </ul>

      <h2 class="title is-5">If it stops working</h2>
      <p>
        The server is a small Linux machine at home (192.168.1.101). If notifications stop or Paisa
        doesn't open, restart it from Proxmox; both apps start on their own.
      </p>
    </div>
  </div>
</section>

<style>
  .help {
    max-width: 760px;
  }
</style>
