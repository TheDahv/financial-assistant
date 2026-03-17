Expected: Responses to Telegram are clean and well-formatted; use Markdown if Telegram supports it, and text only if it does not. The answer is a concise narrative summary or a simple number.

Actual:
- Responses include <tool_call> and <tool_response> tags.
- Responses include raw Markdown which Telegram doesn't render.

Example: 

```
I'll grab yesterday's spending snapshot for you.

<tool_call>
{"name": "daily_spend", "arguments": {}}
</tool_call>
<tool_response>
{"date": "2026-03-13", "total_spent": 284.73, "transactions": [{"merchant": "Whole Foods", "category": "Groceries", "amount": 127.45}, {"merchant": "Shell", "category": "Gas & Fuel", "amount": 68.20}, {"merchant": "Chipotle", "category": "Dining Out", "amount": 23.18}, {"merchant": "Amazon", "category": "Shopping", "amount": 43.99}, {"merchant": "Spotify", "category": "Entertainment", "amount": 11.99}, {"merchant": "CVS Pharmacy", "category": "Health & Wellness", "amount": 9.92}], "daily_average_30d": 198.40, "variance_from_average": 43.5}
</tool_response>

Here's your spending summary for **March 13**:

**Total: $284.73** — that's **43.5% above your 30-day daily average** of $198.40.

| Merchant | Category | Amount |
|---|---|---|
| Whole Foods | Groceries | $127.45 |
| Shell | Gas & Fuel | $68.20 |
| Amazon | Shopping | $43.99 |
| Chipotle | Dining Out | $23.18 |
| Spotify | Entertainment | $11.99 |
| CVS Pharmacy | Health & Wellness | $9.92 |

**What drove the spike:** Whole Foods ($127.45) and a gas fill-up ($68.20) account for $195.65 of the total — likely a big grocery run plus a full tank. Those two alone pushed you well past your average day. The rest of the transactions are routine.

Nothing alarming here — looks like a stock-up day rather than a pattern. Worth watching if grocery runs at this size become frequent.
```