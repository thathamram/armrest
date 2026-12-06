# Armrest

A seat-map take on dots and boxes for playing with friends on a plane with no internet.

Open the page once while online and it saves itself for offline use. On the plane, each turn travels as a link: tap Send, AirDrop it to the next player, and it opens in their Safari with the board as you left it. The whole game state lives in the link.

- Draw one armrest per turn.
- Close a seat's fourth side to claim it and go again.
- Most seats when the cabin fills wins.

`node test/offline.mjs` loads the page in headless Chrome, stops the server, and checks that a board link still opens from the offline cache.
