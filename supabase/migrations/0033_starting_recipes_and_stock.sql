-- 0033 — Starting recipes, costs and opening stock (ESTIMATES)
--
-- The stock rules of 0014/0015 were live, but there was no recipe yet, so no
-- sale moved any stock. This fills in every item, size and paid extra on sale
-- (menu of 0028/0029). The quantities, costs and the opening stock are
-- estimates to start with, asked for by the owner on 2026-12-14: the shop
-- corrects them in Menu → Recipe, Stock → Import and with a stocktake.
-- Made by scripts/stock-estimate.mjs; the same numbers are in docs/stock-estimate.
-- Only for this client (docs/NEW_CLIENT_SETUP.md).

create temporary table est_ingredients (no int, name text, unit text, category text, min_level numeric, avg_cost numeric, stock numeric) on commit drop;
insert into est_ingredients values
(1,'Flour (maida)','g','Dough and bread',20000,0.13,100000),
(2,'Yeast','g','Dough and bread',500,1.2,3000),
(3,'Burger bun','pcs','Dough and bread',40,28,250),
(4,'Shawarma bread','pcs','Dough and bread',30,20,150),
(5,'Paratha','pcs','Dough and bread',30,30,150),
(6,'Bread slice','pcs','Dough and bread',30,9,150),
(7,'Pasta (dry)','g','Dough and bread',3000,0.4,15000),
(8,'Boneless chicken','g','Meat',10000,0.95,60000),
(9,'Chicken wing','pcs','Meat',50,25,300),
(10,'Chicken leg piece','pcs','Meat',10,170,40),
(11,'Chicken chest piece','pcs','Meat',10,200,40),
(12,'Chicken patty','pcs','Meat',30,60,150),
(13,'Beef patty','pcs','Meat',15,150,60),
(14,'Chicken nugget','pcs','Meat',50,20,300),
(15,'Chapli kabab (raw)','pcs','Meat',15,60,80),
(16,'Seekh kabab (raw)','pcs','Meat',20,40,120),
(17,'Mozzarella cheese','g','Dairy',8000,1.5,40000),
(18,'Cheese slice','pcs','Dairy',40,28,250),
(19,'Cream','ml','Dairy',2000,0.9,10000),
(20,'Milk','ml','Dairy',3000,0.22,15000),
(21,'Onion','g','Vegetables',3000,0.12,20000),
(22,'Capsicum','g','Vegetables',3000,0.2,15000),
(23,'Tomato','g','Vegetables',3000,0.12,15000),
(24,'Cabbage','g','Vegetables',3000,0.08,15000),
(25,'Lettuce','g','Vegetables',1000,0.3,6000),
(26,'Olives','g','Vegetables',1000,1.2,5000),
(27,'Mushroom','g','Vegetables',1000,1,4000),
(28,'Sweet corn','g','Vegetables',1000,0.5,5000),
(29,'Frozen fries','g','Frozen',10000,0.45,50000),
(30,'Pizza sauce','g','Sauces',3000,0.35,20000),
(31,'Mayonnaise','g','Sauces',3000,0.55,20000),
(32,'Ketchup','g','Sauces',2000,0.3,15000),
(33,'Hot sauce','g','Sauces',1000,0.45,6000),
(34,'B.B.Q sauce','g','Sauces',1000,0.6,6000),
(35,'White sauce mix','g','Sauces',1000,0.7,6000),
(36,'Cooking oil','ml','Dry goods',10000,0.52,60000),
(37,'Chicken spice mix','g','Dry goods',1000,1.2,8000),
(38,'Breading flour','g','Dry goods',5000,0.3,30000),
(39,'Pizza box small','pcs','Packing',30,25,200),
(40,'Pizza box medium','pcs','Packing',30,35,200),
(41,'Pizza box large','pcs','Packing',30,50,200),
(42,'Pizza box family','pcs','Packing',15,70,80),
(43,'Food box','pcs','Packing',50,15,400),
(44,'Wrapping paper','pcs','Packing',100,3,1000),
(45,'Dip cup','pcs','Packing',50,4,400),
(46,'Drink 350 ml','pcs','Drinks',24,60,120),
(47,'Drink half liter','pcs','Drinks',24,75,120),
(48,'Drink 1 liter','pcs','Drinks',12,130,72),
(49,'Drink 1.5 liter','pcs','Drinks',12,165,72),
(50,'Drink 2 liter','pcs','Drinks',6,170,36),
(51,'Drink 2.25 liter','pcs','Drinks',6,230,36),
(52,'Water small','pcs','Drinks',24,35,96),
(53,'Water large','pcs','Drinks',12,70,48),
(54,'Juice pack','pcs','Drinks',10,50,40),
(55,'Pound cake','pcs','Deal items',2,500,6),
(56,'Toy','pcs','Deal items',5,60,25);

-- sizes: S, M, L, P (family), '' = the item has none.
-- uses: "number of the ingredient above:quantity for each size", in g, ml or pieces.
create temporary table est_items (type text, name text, sizes text, uses text) on commit drop;
insert into est_items values
('item','Chicken Tikka Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Fajita Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:20/35/55/80 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Tandoori Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Bar B Q Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 34:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Hot & Spicy Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 33:8/15/22/35 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Supreme Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 26:5/10/15/25 27:10/20/30/45 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Mughlai Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 19:10/20/30/45 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Afghani Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 19:10/20/30/45 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Achari Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:5/8/12/18 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Peri Peri Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 33:8/15/22/35 31:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Cheese Lover Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:80/150/220/340 39:1/0/0/0 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Vegetable Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 26:5/10/15/25 27:10/20/30/45 28:10/20/30/45 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Crave Station Special Pizza','MLP','1:200/300/450 2:2/3/4.5 36:14/20/30 30:60/90/130 17:150/220/340 40:1/0/0 21:25/40/60 22:25/40/60 23:20/30/45 8:90/140/220 37:5/8/12 26:10/15/25 27:20/30/45 31:22/35/50 41:0/1/0 42:0/0/1'),
('item','Chicken Crown Crust Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:80/150/220/340 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 31:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Gola Kabab Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 16:2/4/6/10 31:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Lasagna Pizza','MLP','1:200/300/450 2:2/3/4.5 36:14/20/30 30:60/90/130 17:150/220/340 40:1/0/0 21:25/40/60 22:25/40/60 23:20/30/45 8:90/140/220 37:5/8/12 7:45/70/110 35:12/18/28 41:0/1/0 42:0/0/1'),
('item','Chicken Behari Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 26:5/10/15/25 31:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Shahi Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 19:10/20/30/45 26:5/10/15/25 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Bonfire Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 33:8/15/22/35 26:5/10/15/25 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Special Tikka Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 26:5/10/15/25 31:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Special Fajita Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 26:5/10/15/25 27:10/20/30/45 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Chicken Malai Boti Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 19:10/20/30/45 31:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Crave Station Kababish Pizza','SMLP','1:110/200/300/450 2:1/2/3/4.5 36:8/14/20/30 30:35/60/90/130 17:60/110/160/250 39:1/0/0/0 21:15/25/40/60 22:15/25/40/60 23:10/20/30/45 8:50/90/140/220 37:3/5/8/12 16:1/2/3/5 31:12/22/35/50 40:0/1/0/0 41:0/0/1/0 42:0/0/0/1'),
('item','Crave Station Extreme Kabab Crust','MLP','1:200/300/450 2:2/3/4.5 36:14/20/30 30:60/90/130 17:150/220/340 40:1/0/0 21:25/40/60 22:25/40/60 23:20/30/45 8:90/140/220 37:5/8/12 16:2/3/5 31:22/35/50 41:0/1/0 42:0/0/1'),
('item','Double Extreme Pizza','ML','1:200/300 2:2/3 36:14/20 30:60/90 17:150/220 40:1/0 21:25/40 22:25/40 23:20/30 8:180/280 37:10/16 26:10/15 27:20/30 31:22/35 41:0/1'),
('item','Fries','SLP','29:150/270/350 36:15/27/35 32:15/15/15 43:1/1/1'),
('item','Loaded Fries','SL','29:180/360 36:18/36 32:15/30 43:1/1 8:60/120 18:2/4 31:25/50 37:3/6'),
('item','Zinger Fries','SL','29:180/360 36:43/86 32:15/30 43:1/1 8:100/200 38:30/60 37:4/8 18:1/2 31:25/50'),
('item','Alfredo Pasta','SL','7:100/200 8:80/160 35:15/30 20:80/160 19:40/80 17:25/50 36:8/16 37:4/8 43:1/1'),
('item','Creamy Pasta','SL','7:100/200 8:80/160 35:15/30 20:80/160 19:55/110 17:25/50 36:8/16 37:4/8 43:1/1'),
('item','Crispy Pasta','SL','7:100/200 8:80/160 35:15/30 20:80/160 19:40/80 17:25/50 36:23/46 37:4/8 43:1/1 38:25/50'),
('item','Crave Station Special Pasta','SL','7:100/200 8:80/160 35:15/30 20:80/160 19:40/80 17:45/90 36:8/16 37:4/8 43:1/1 26:8/16 27:15/30'),
('item','Zinger Burger','','8:100 38:30 37:4 36:25 3:1 31:20 32:8 25:12 44:1'),
('item','Zinger Cheese Burger','','8:100 38:30 37:4 36:25 3:1 31:20 32:8 25:12 44:1 18:1'),
('item','Patty Burger','','12:1 36:10 3:1 31:20 32:8 25:12 44:1'),
('item','Chicken Cheese Patty Burger','','12:1 36:10 3:1 31:20 32:8 25:12 44:1 18:1'),
('item','Grilled Burger','','8:90 37:5 36:8 3:1 31:20 32:8 25:12 44:1'),
('item','Tower Burger','','8:100 38:30 37:4 36:35 12:1 3:1 31:20 32:8 25:12 44:1 18:1'),
('item','Pizza Burger','','12:1 36:10 3:1 31:20 32:8 25:12 44:1 17:25 30:15'),
('item','Hot & Spicy Burger','','12:1 36:10 3:1 31:20 32:8 25:12 44:1 33:12'),
('item','Malai Boti Burger','','8:90 37:5 36:8 3:1 31:20 32:8 25:12 44:1 19:10'),
('item','Double Zinger Burger','','8:200 38:60 37:8 36:50 3:1 31:20 32:8 25:12 44:1'),
('item','Crave Station Special Pizza Burger','','12:1 36:10 3:1 31:20 32:8 25:12 44:1 17:25 30:15 18:1'),
('item','Crave Station Special Zinger Burger','','8:100 38:30 37:4 36:25 3:1 31:20 32:8 25:12 44:1 18:1 33:10'),
('item','Beef Burger','','13:1 36:10 3:1 31:20 32:8 25:12 44:1'),
('item','Beef Cheese Burger','','13:1 36:10 3:1 31:20 32:8 25:12 44:1 18:1'),
('item','Special Beef Burger','','13:2 36:20 3:1 31:20 32:8 25:12 44:1 18:2'),
('item','Malai Boti Roll','','8:90 37:5 36:8 5:1 31:20 21:15 24:25 44:1 19:10'),
('item','Behari Malai Boti Roll','','8:105 37:5 36:8 5:1 31:20 21:15 24:25 44:1 19:10'),
('item','Behari Cheese Roll','','8:90 37:5 36:8 5:1 31:20 21:15 24:25 44:1 18:1'),
('item','Behari Shawarma','','8:90 37:5 36:8 4:1 31:20 21:15 24:25 44:1'),
('item','Chicken Roll','','8:90 37:5 36:8 5:1 31:20 21:15 24:25 44:1'),
('item','Zinger Paratha','','8:100 38:30 37:4 36:25 5:1 31:20 21:15 24:25 44:1'),
('item','Behari Roll','','8:90 37:5 36:8 5:1 31:20 21:15 24:25 44:1'),
('item','Chicken Cheese Shawarma','','8:63 37:3.5 36:5.6 4:1 31:20 21:15 24:25 44:1 18:1'),
('item','Chicken Shawarma','','8:63 37:3.5 36:5.6 4:1 31:20 21:15 24:25 44:1'),
('item','Zinger Shawarma','','8:100 38:30 37:4 36:25 4:1 31:20 21:15 24:25 44:1'),
('item','Zinger Cheese Shawarma','','8:100 38:30 37:4 36:25 4:1 31:20 21:15 24:25 44:1 18:1'),
('item','Turkish Roll','','8:90 37:5 36:8 5:1 31:20 21:15 24:25 44:1 17:20'),
('item','Hot Wings (10 Pcs)','','9:10 38:80 36:70 37:10 33:30 43:1 31:25 45:1'),
('item','B.B.Q Wings (10 Pcs)','','9:10 38:80 36:70 37:10 34:50 43:1 31:25 45:1'),
('item','Nuggets (10 Pcs)','','14:10 36:40 43:1 31:25 45:1'),
('item','Hot Shot (10 Pcs)','','8:150 38:50 36:50 37:5 43:1 31:25 45:1'),
('item','Leg Piece','','10:1 38:35 36:30 37:5 43:1'),
('item','Chest Piece','','11:1 38:40 36:30 37:5 43:1'),
('item','Chapli Kabab','','15:1 36:12 44:1'),
('item','Seekh Kabab','','16:1 36:4 44:1'),
('item','Nuggets (5 Pcs)','','14:5 36:20 43:1'),
('item','Hot Wings (5 Pcs)','','9:5 38:40 36:35 37:5 33:15 43:1'),
('item','B.B.Q Wings (5 Pcs)','','9:5 38:40 36:35 37:5 34:25 43:1'),
('item','Wings (3 Pcs)','','9:3 38:24 36:21 37:3 43:1'),
('item','Hot Shot (5 Pcs)','','8:75 38:25 36:25 37:2.5 43:1'),
('item','Chapli Burger','','15:1 36:12 3:1 31:20 32:8 25:12 44:1'),
('item','Pound Cake','','55:1'),
('item','Juice','','54:1'),
('item','Toy','','56:1'),
('item','Dip Sauce','','31:25 45:1'),
('item','Cheese Slice','','18:1'),
('item','Drink (350ml)','','46:1'),
('item','Drink (Half Liter)','','47:1'),
('item','Drink (1 Liter)','','48:1'),
('item','Drink (1.5 Liter)','','49:1'),
('item','Drink (2 Liter)','','50:1'),
('item','Drink (2.25 Liter)','','51:1'),
('item','Small Water','','52:1'),
('item','Large Water','','53:1'),
('item','Pizza Sandwich','','1:150 2:1.5 36:21.6 17:80 30:40 31:25 21:20 22:20 43:1 8:108 37:6'),
('item','Behari Pizza Sandwich','','1:150 2:1.5 36:24 17:80 30:40 31:25 21:20 22:20 43:1 8:135 37:7.5'),
('item','Tikka / Fajita Sandwich','','6:3 31:25 24:25 23:15 43:1 8:72 37:4 36:6.4'),
('item','Malai Boti Sandwich','','6:3 31:25 24:25 23:15 43:1 8:90 37:5 36:8 19:10'),
('item','Crave Station Special Sandwich','','6:4 31:25 24:25 23:15 43:1 8:117 37:6.5 36:10.4 18:1 17:30'),
('extra','Extra Cheese','SMLP','17:30/45/60/70'),
('extra','Extra Chicken','SMLP','8:40/60/80/100');

create temporary table est_recipes on commit drop as
select e.type, e.name, z.size, jsonb_object_agg(i.name, split_part(split_part(u.use, ':', 2), '/', z.n::int)::numeric)
                                 filter (where split_part(split_part(u.use, ':', 2), '/', z.n::int)::numeric > 0) as lines
  from est_items e
  cross join lateral regexp_split_to_table(e.sizes, '') with ordinality z(size, n)
  cross join lateral regexp_split_to_table(e.uses, ' ') u(use)
  join est_ingredients i on i.no = split_part(u.use, ':', 1)::int
 group by e.type, e.name, z.size;

do $$
declare v_missing text; v_n int;
begin
  -- Never over something a person entered.
  if exists (select 1 from public.ingredients) or exists (select 1 from public.recipes) or exists (select 1 from public.modifier_recipes) then
    raise exception 'There are ingredients or recipes already';
  end if;

  select string_agg(e.type || ' ' || e.name || ' ' || e.size, ', ') into v_missing from est_recipes e
   where 1 <> case e.type
     when 'item' then (select count(*) from public.menu_items m where m.deleted_at is null and m.name = e.name
                         and case when e.size = '' then jsonb_array_length(coalesce(m.variants, '[]'::jsonb)) = 0
                                  else exists (select 1 from jsonb_array_elements(coalesce(m.variants, '[]'::jsonb)) v where v ->> 'code' = e.size) end)
     else (select count(*) from public.modifier_options o join public.modifier_groups g on g.id = o.group_id
            where g.name = 'Extra Toppings' and o.name = e.name and o.active) end;
  if v_missing is not null then raise exception 'Not on the menu, or there twice: %', v_missing; end if;

  insert into public.ingredients (name, unit, category, min_level, avg_cost)
  select e.name, e.unit, e.category, e.min_level, e.avg_cost from est_ingredients e;

  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_name, business_date)
  select i.id, e.stock, 'adjustment', 'opening', i.id::text, 'Opening stock (estimate)', i.avg_cost, 'System setup', private.current_business_date()
    from est_ingredients e join public.ingredients i on i.name = e.name;

  insert into public.recipes (menu_item_id, size_code, ingredient_id, qty)
  select m.id, e.size, i.id, l.value::numeric
    from est_recipes e join public.menu_items m on m.name = e.name and m.deleted_at is null
    cross join lateral jsonb_each_text(e.lines) l join public.ingredients i on i.name = l.key
   where e.type = 'item';
  insert into public.modifier_recipes (option_id, size_code, ingredient_id, qty)
  select o.id, e.size, i.id, l.value::numeric
    from est_recipes e join public.modifier_options o on o.name = e.name and o.active
    join public.modifier_groups g on g.id = o.group_id and g.name = 'Extra Toppings'
    cross join lateral jsonb_each_text(e.lines) l join public.ingredients i on i.name = l.key
   where e.type = 'extra';

  select (select count(*) from public.recipes) + (select count(*) from public.modifier_recipes) into v_n;
  if v_n <> (select sum((select count(*) from jsonb_object_keys(e.lines))) from est_recipes e) then raise exception 'A recipe line is missing'; end if;
  insert into public.audit_log (action, table_name, record_id, new_data)
  values ('recipe_change', 'recipes', 'all', jsonb_build_object('note', 'Starting recipes (estimates), migration 0033', 'recipes', (select count(*) from est_recipes), 'lines', v_n));
end $$;
