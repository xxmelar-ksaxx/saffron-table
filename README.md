# Saffron Table

Saffron Table is a Mediterranean restaurant ordering assistant built for the Foodics AI Engineer challenge. It remembers how you like to eat and lets you plan, edit and confirm an order from your phone or desktop.

**[Try the live demo](https://saffron.yousif0.com/)**

![Saffron’s Friday dinner chat proposes two Shish Tawook, two Harissa Salmon and a shared Garden Fattoush for four diners, totaling $101.](docs/images/saffron-chat.png)

## Take a seat

Enter a fictional email and, on your first visit, a name. The email is your demo ID. Use it again to return to your preferences and order history.

**Day** and **Time** start at your local weekday and meal period. Use the selectors to simulate Sunday breakfast or Friday dinner and see how the recommendations change.

Prefer to run it locally? You’ll need Node.js, MongoDB and a DeepSeek API key. [Setup and run guide](docs/README.md)

## The baseline

- **Menu recommendations.** Explore 24 dishes across eight categories with photos, prices, ingredients, allergens, spice levels and estimated calories.
- **Conversational preferences.** “I usually eat vegetarian at lunch” carries across visits. “Under $15 today” applies to this meal.
- **Evolving tastes.** Each diner has a separate profile. Say “I no longer like chicken” and Saffron updates what it remembers for future chats.

## Our deep dive — personalized ordering through chat

Our goal was to let diners go from “What looks good?” to a bag they can review, with fewer trips back to the menu.

| Try saying | What Saffron does |
| --- | --- |
| “Dinner for me and three friends. One friend avoids eggs. Include a salad to share.” | Proposes four mains and a shared salad, checks the listed ingredients, and shows the price. The friend’s restriction applies to this meal. |
| “Add the whole plan.” Then “Take one salad out.” | Adds the proposed quantities and removes one serving. You confirm the demo order after reviewing the bag. |
| “How many calories are in my bag?” | Calculates the estimate from the actual dishes and serving counts. |

On a return visit, Saffron can offer your last breakfast first and suggest alternatives. Confirmed orders also help it learn your usual price range by weekday and meal period. In 12 scripted repeat-order scenarios, keeping that context picked the expected dish first **12 times**, compared with **4 times** when the same order histories were pooled. [Memory evaluation](scripts/evaluate-memory.mjs)

## How it works

![The diner’s browser talks to the Saffron server, which uses DeepSeek and MongoDB. A separate path delivers dish photos from storage through CloudFront.](docs/images/saffron-architecture.jpg)

The **Node.js/Express** app runs on the MFS server behind Nginx. **DeepSeek** interprets each request using the conversation, menu and current bag. The server checks the selected dishes and quantities and calculates the totals. **MongoDB** stores profiles, conversations and confirmed orders. Photos are uploaded to S3-compatible storage with **Boto3**, the AWS SDK for Python, and delivered through **Amazon CloudFront**.

## Demo admin

Enter **admin@email.com** and open **Admin** to see the most-ordered dishes, orders by meal period, simulated sales, and average order value.
