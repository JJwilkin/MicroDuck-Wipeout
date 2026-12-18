# Vision

MicroDuck Wipeout is a public obstacle course for a small real robot, Pollen's Microduck: a
two-legged duck about 20 cm tall with 14 servos. Everything runs in MuJoCo with the robot's
real servo model, so what a duck does here is what a trained policy really does.

People do five things on the site: drive a duck themselves, watch an autopilot run, assemble
a build (body, gear such as rollers or stilts, skills from the Hugging Face hub, a pilot),
watch other people's runs, and enter the leaderboard. Ranked runs are re-simulated on a
server on hidden courses.

The tone is slapstick sport: a tiny earnest robot on an oversized game-show course over
water, getting swept, bonked and dunked, and sometimes making it. The physics is serious;
the presentation is fun. Wipeouts are the highlight, not a failure state to hide.

What graphics must do:

- Make a 20 cm robot on a 44 cm-wide deck read clearly on a phone and look great on a desktop.
- Make every obstacle legible: a viewer should understand what it does within a second.
- Make hits, falls and splashes land: timing, spray, sound, a camera that catches them.
- Make spectating feel like a broadcast: cameras that cut, ghosts of rivals, instant replays.
- Never misrepresent the physics.
