export const days = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
export const slots = [
  { id: 'breakfast', label: '6 AM – 11 AM', startHour: 6, endHour: 11 },
  { id: 'lunch', label: '11 AM – 3 PM', startHour: 11, endHour: 15 },
  { id: 'afternoon', label: '3 PM – 6 PM', startHour: 15, endHour: 18 },
  { id: 'dinner', label: '6 PM – 10 PM', startHour: 18, endHour: 22 },
  { id: 'late', label: '10 PM – 6 AM', startHour: 22, endHour: 6 },
];
const menus = [];
function category(name, times, items) {
  for (const [
    id,
    title,
    price,
    description,
    ingredients,
    allergens,
    tags,
    spice,
  ] of items) {
    menus.push({
      id,
      name: title,
      category: name,
      price,
      description,
      ingredients: ingredients.split(', '),
      allergens: allergens ? allergens.split(', ') : [],
      tags: tags.split(', '),
      spice,
      slots: times,
    });
  }
}
category(
  'Breakfast',
  ['breakfast', 'lunch'],
  [
    [
      'shakshuka',
      'Skillet Shakshuka',
      13,
      'Soft eggs simmered in a gently spiced tomato and pepper sauce, with warm sourdough.',
      'egg, tomato, bell pepper, onion, garlic, cumin, paprika, parsley, sourdough, olive oil, salt',
      'egg, wheat',
      'vegetarian, eggs, savory, tomato',
      1,
    ],
    [
      'labneh-toast',
      'Labneh Toast',
      10,
      'Thick labneh, crisp cucumber and fresh mint on toasted sourdough.',
      'sourdough, labneh, cucumber, mint, olive oil, salt',
      'milk, wheat',
      'vegetarian, light, creamy, savory',
      0,
    ],
    [
      'date-pancakes',
      'Date Pancakes',
      12,
      'A short stack of date pancakes with date syrup and a spoonful of yogurt.',
      'wheat flour, dates, milk, egg, butter, yogurt, date syrup, baking powder, salt',
      'wheat, milk, egg',
      'vegetarian, sweet, fluffy, dates',
      0,
    ],
  ],
);
category(
  'Grain Bowls',
  ['lunch', 'dinner'],
  [
    [
      'lemon-chicken-bowl',
      'Lemon Chicken Bowl',
      16,
      'Lemon-grilled chicken over brown rice with cucumber and parsley.',
      'chicken, brown rice, cucumber, lemon, parsley, olive oil, salt',
      '',
      'gluten-free, chicken, grilled, citrus, high-protein',
      0,
    ],
    [
      'falafel-bowl',
      'Herby Falafel Bowl',
      14,
      'Crisp chickpea falafel, quinoa and chopped cucumber with lemon tahini.',
      'chickpea, quinoa, cucumber, tahini, lemon, parsley, garlic, cumin, olive oil, salt',
      'sesame',
      'vegan, vegetarian, gluten-free, falafel, chickpea, earthy',
      1,
    ],
    [
      'salmon-grain-bowl',
      'Salmon Grain Bowl',
      22,
      'Seared salmon, farro and greens with a bright lemon dressing.',
      'salmon, farro, spinach, cucumber, lemon, olive oil, salt',
      'fish, wheat',
      'seafood, fish, citrus, high-protein',
      0,
    ],
  ],
);
category(
  'Salads',
  ['lunch', 'afternoon', 'dinner'],
  [
    [
      'fattoush',
      'Garden Fattoush',
      11,
      'Crisp romaine and toasted pita dressed with lemon and sumac.',
      'romaine, tomato, cucumber, radish, pita, sumac, lemon, olive oil, salt',
      'wheat',
      'vegan, vegetarian, light, crunchy, citrus',
      0,
    ],
    [
      'beet-feta-salad',
      'Roasted Beet & Feta',
      13,
      'Sweet beets, peppery arugula and feta finished with toasted walnuts.',
      'beet, feta, arugula, walnut, lemon, olive oil, salt',
      'milk, tree nuts',
      'vegetarian, gluten-free, earthy, light',
      0,
    ],
    [
      'chicken-caesar',
      'Chicken Caesar',
      16,
      'Grilled chicken and romaine with parmesan, sourdough croutons and Caesar dressing.',
      'chicken, romaine, parmesan, sourdough, egg, anchovy, mustard, lemon, garlic, olive oil, salt',
      'milk, wheat, egg, fish, mustard',
      'chicken, grilled, crunchy, high-protein',
      0,
    ],
  ],
);
category(
  'Mezze',
  ['lunch', 'afternoon', 'dinner', 'late'],
  [
    [
      'hummus',
      'Hummus & Warm Pita',
      8,
      'Silky chickpea hummus with tahini, olive oil and warm pita.',
      'chickpea, tahini, pita, lemon, garlic, olive oil, paprika, salt',
      'sesame, wheat',
      'vegan, vegetarian, chickpea, creamy, shareable',
      0,
    ],
    [
      'muhammara',
      'Roasted Pepper Muhammara',
      10,
      'A smoky red pepper and walnut dip, with pomegranate molasses and pita.',
      'red pepper, walnut, pita, breadcrumbs, pomegranate molasses, chili, olive oil, cumin, salt',
      'tree nuts, wheat',
      'vegan, vegetarian, smoky, shareable',
      2,
    ],
    [
      'halloumi-bites',
      'Grilled Halloumi Bites',
      12,
      'Golden halloumi finished with mint, lemon and a drizzle of honey.',
      'halloumi, mint, lemon, honey, olive oil',
      'milk',
      'vegetarian, gluten-free, grilled, cheesy, shareable',
      0,
    ],
  ],
);
category(
  'Wraps & Flatbreads',
  ['lunch', 'afternoon', 'late'],
  [
    [
      'chicken-shawarma',
      'Chicken Shawarma Wrap',
      13,
      'Spiced chicken, pickles and garlic sauce wrapped in soft pita.',
      'chicken, pita, cucumber pickle, garlic, lemon, cumin, paprika, coriander, olive oil, salt',
      'wheat',
      'chicken, garlicky, savory, wrap',
      1,
    ],
    [
      'falafel-wrap',
      'Falafel Wrap',
      11,
      'Parsley falafel, crunchy tomato and cucumber with lemon tahini in pita.',
      'chickpea, parsley, tomato, cucumber, tahini, lemon, garlic, cumin, pita, olive oil, salt',
      'sesame, wheat',
      'vegan, vegetarian, falafel, chickpea, wrap',
      1,
    ],
    [
      'steak-flatbread',
      'Steak Flatbread',
      19,
      'Grilled steak, arugula and yogurt on a flame-toasted flatbread.',
      'beef, flatbread, arugula, yogurt, garlic, lemon, olive oil, salt',
      'wheat, milk',
      'beef, grilled, savory, high-protein',
      0,
    ],
  ],
);
category(
  'From the Grill',
  ['dinner', 'late'],
  [
    [
      'shish-tawook',
      'Shish Tawook',
      18,
      'Grilled lemon-yogurt chicken skewers with rice and charred peppers.',
      'chicken, yogurt, rice, bell pepper, garlic, lemon, paprika, olive oil, salt',
      'milk',
      'gluten-free, chicken, grilled, citrus, high-protein',
      1,
    ],
    [
      'lamb-chops',
      'Rosemary Lamb Chops',
      32,
      'Rosemary-grilled lamb chops with crisp potatoes and lemon.',
      'lamb, potato, rosemary, garlic, lemon, olive oil, salt',
      '',
      'gluten-free, lamb, grilled, savory, high-protein',
      0,
    ],
    [
      'harissa-salmon',
      'Harissa Salmon',
      27,
      'Harissa-glazed salmon with roasted carrots and lemon.',
      'salmon, carrot, chili, red pepper, cumin, coriander, garlic, lemon, olive oil, salt',
      'fish',
      'gluten-free, seafood, fish, grilled, high-protein',
      3,
    ],
  ],
);
category(
  'Pasta & Risotto',
  ['lunch', 'dinner'],
  [
    [
      'wild-mushroom-risotto',
      'Wild Mushroom Risotto',
      20,
      'Arborio rice folded with sautéed mushrooms and vegetarian hard cheese.',
      'arborio rice, mushroom, onion, garlic, vegetarian hard cheese, butter, parsley, vegetable stock, salt',
      'milk',
      'vegetarian, gluten-free, creamy, earthy, mushroom',
      0,
    ],
    [
      'spicy-rigatoni',
      'Spicy Tomato Rigatoni',
      16,
      'Ridged rigatoni in a slow-cooked tomato sauce with red chili and basil.',
      'rigatoni, tomato, garlic, red chili, basil, olive oil, salt',
      'wheat',
      'vegan, vegetarian, pasta, tomato, spicy',
      3,
    ],
    [
      'lemon-shrimp-orzo',
      'Lemon Shrimp Orzo',
      23,
      'Garlic shrimp and tender orzo with lemon zest and fresh parsley.',
      'shrimp, orzo, garlic, lemon, parsley, butter, olive oil, salt',
      'shellfish, wheat, milk',
      'seafood, citrus, pasta, garlicky',
      1,
    ],
  ],
);
category(
  'Something Sweet',
  ['afternoon', 'dinner', 'late'],
  [
    [
      'pistachio-baklava',
      'Pistachio Baklava',
      8,
      'Layers of crisp phyllo, pistachio and fragrant honey syrup.',
      'phyllo, pistachio, butter, honey, lemon, sugar',
      'wheat, milk, tree nuts',
      'vegetarian, sweet, crunchy, dessert',
      0,
    ],
    [
      'rose-panna-cotta',
      'Rose Panna Cotta',
      9,
      'A delicate rose-scented cream set with agar and finished with berries.',
      'cream, milk, rose water, sugar, agar, raspberry',
      'milk',
      'vegetarian, gluten-free, creamy, floral, dessert',
      0,
    ],
    [
      'chocolate-tahini-brownie',
      'Chocolate Tahini Brownie',
      8,
      'Dark chocolate brownie marbled with tahini and finished with flaky salt.',
      'dark chocolate, tahini, wheat flour, butter, sugar, egg, cocoa, salt',
      'sesame, wheat, milk, egg',
      'vegetarian, sweet, chocolate, dessert',
      0,
    ],
  ],
);
export const catalog = menus;
export const dishMap = new Map(menus.map((dish) => [dish.id, dish]));
export function publicMenu(baseUrl = '') {
  return menus.map((dish) => ({
    ...dish,
    images: [1, 2].map(
      (angle) => baseUrl + '/dishes/' + dish.id + '-' + angle + '.webp',
    ),
  }));
}
export function validContext({ day, slot } = {}) {
  return days.includes(day) && slots.some((item) => item.id === slot);
}
