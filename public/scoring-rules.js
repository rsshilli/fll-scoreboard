// BIOGLOW robot game scoring, taken from FIRST's "fll-challenge-bioglow-excel-scorer" workbook
// (Scoring Worksheet, column H). Loaded by the /scoring page and by the server, which
// recalculates every saved score from the answers so the two can never disagree.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.FLLScoring = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    const YES_NO = ['No', 'Yes'];
    const count = max => Array.from({ length: max + 1 }, (_, i) => String(i));

    // Every answer is the index of the chosen option: 0 = first option ("No" or "0").
    const MISSIONS = [
        { code: 'Inspection', title: 'Equipment inspection', questions: [
            { id: 'inspection', text: 'The robot and all equipment fit completely in one launch area and under the height limit', options: YES_NO }
        ] },
        { code: 'M01', title: 'Mission 01', questions: [
            { id: 'm01Drone', text: 'The drone is no longer touching the mat', options: YES_NO },
            { id: 'm01Lidar', text: 'Bonus: the LiDAR map is completely flipped over, with the scan marker at least partly in the survey area', options: YES_NO }
        ] },
        { code: 'M02', title: 'Mission 02', questions: [
            { id: 'm02Seeds', text: 'Seeds no longer touching the stalk', options: count(3) }
        ] },
        { code: 'M03', title: 'Mission 03', questions: [
            { id: 'm03Flag', text: 'The research flag is down', options: YES_NO },
            { id: 'm03Rock', text: 'Bonus: the rock has been returned to its original starting position', options: YES_NO }
        ] },
        { code: 'M04', title: 'Mission 04', questions: [
            { id: 'm04Leaves', text: 'Leaves no longer touching the nest', options: count(2) },
            { id: 'm04Katydid', text: 'The katydid is at least partly in the leaf habitat', options: YES_NO },
            { id: 'm04Bonus', text: 'Bonus: the katydid is in its original position and stayed at least partly in the leaf habitat all match', options: YES_NO }
        ] },
        { code: 'M05', title: 'Mission 05', questions: [
            { id: 'm05Root', text: 'The plant root is extended', options: ['No', 'Partially', 'Completely'] }
        ] },
        { code: 'M06', title: 'Mission 06', questions: [
            { id: 'm06Ant', text: 'The ant is touching the nest', options: YES_NO },
            { id: 'm06Fragments', text: 'Leaf fragments contained within the nest', options: count(4) }
        ] },
        { code: 'M07', title: 'Mission 07', questions: [
            { id: 'm07Mycelium', text: 'The mycelium is completely extended', options: YES_NO },
            { id: 'm07Connections', text: "Bonus: connections between this team's extended mycelium and the other team's fully extended plant root", options: count(2) }
        ] },
        { code: 'M08', title: 'Mission 08', questions: [
            { id: 'm08Vine', text: 'The vine is touching the mat', options: YES_NO }
        ] },
        { code: 'M09', title: 'Mission 09', questions: [
            { id: 'm09Platform', text: 'The research platform is raised', options: YES_NO },
            { id: 'm09Camera', text: 'The camera trap is deployed', options: YES_NO },
            { id: 'm09Seed', text: 'The seed is no longer touching the tree', options: YES_NO }
        ] },
        { code: 'M10', title: 'Mission 10', questions: [
            { id: 'm10Spider', text: 'The spider habitat is in its original starting position', options: YES_NO },
            { id: 'm10Snail', text: 'The snail habitat is in its original starting position', options: YES_NO }
        ] },
        { code: 'M11', title: 'Mission 11', questions: [
            { id: 'm11RootCover', text: 'The root cover is down, touching the mat', options: YES_NO }
        ] },
        { code: 'M12', title: 'Mission 12', questions: [
            { id: 'm12Cane', text: 'The cane is completely raised, touching the tree', options: YES_NO },
            { id: 'm12Tie', text: 'The support tie is around the post', options: YES_NO }
        ] },
        { code: 'M13', title: 'Mission 13', questions: [
            { id: 'm13Keystone', text: 'Your keystone species is on the restoration platform, and the young trees are raised', options: YES_NO }
        ] },
        { code: 'M14', title: 'Mission 14', questions: [
            { id: 'm14Contained', text: 'Seeds contained within the replantation station', options: count(4) },
            { id: 'm14Touching', text: 'Bonus: of those, seeds also touching the mat', options: count(4) }
        ] },
        { code: 'M15', title: 'Mission 15', questions: [
            { id: 'm15Canopy', text: 'The nesting canopy is raised', options: YES_NO },
            { id: 'm15Skylight', text: 'The garden skylight is completely in', options: YES_NO },
            { id: 'm15Hatch', text: 'The compost hatch is completely opened, touching the mat', options: YES_NO },
            { id: 'm15Dock', text: 'Dock location', options: ['None', 'Nesting canopy', 'Garden skylight', 'Compost hatch'] }
        ] },
        { code: 'Precision', title: 'Precision tokens', questions: [
            // No default: a referee who skips this would silently cost the team up to 50 points.
            { id: 'precisionTokens', text: 'Precision tokens remaining', options: count(6), required: true }
        ] }
    ];

    const PRECISION_POINTS = [0, 10, 15, 25, 35, 50, 50];

    const QUESTIONS = {};
    MISSIONS.forEach(m => m.questions.forEach(q => { QUESTIONS[q.id] = q; }));

    // Points per mission code. `a` holds every answer as a whole-number option index.
    function missionPoints(a) {
        return {
            Inspection: a.inspection * 20,
            M01: a.m01Drone * 20 + (a.m01Drone ? a.m01Lidar * 10 : 0),
            M02: a.m02Seeds * 10,
            M03: a.m03Flag * 20 + (a.m03Flag ? a.m03Rock * 10 : 0),
            M04: (a.m04Leaves >= 1 && a.m04Katydid ? 10 : 0) + (a.m04Leaves >= 2 && a.m04Katydid ? a.m04Bonus * 20 : 0),
            M05: a.m05Root * 10,
            M06: a.m06Ant ? a.m06Fragments * 10 : 0,
            M07: a.m07Mycelium * 20 + (a.m07Mycelium ? a.m07Connections * 10 : 0),
            M08: a.m08Vine * 30,
            M09: (a.m09Platform + a.m09Camera + a.m09Seed) * 10,
            M10: (a.m10Spider + a.m10Snail) * 10,
            M11: a.m11RootCover * 20,
            M12: a.m12Cane * 20 + a.m12Tie * 10,
            M13: a.m13Keystone * 30,
            M14: a.m14Contained * 5 + Math.min(a.m14Contained, a.m14Touching) * 5,
            M15: (a.m15Canopy + a.m15Skylight + a.m15Hatch) * 10
                + ((a.m15Dock === 1 && a.m15Canopy) || (a.m15Dock === 2 && a.m15Skylight) || (a.m15Dock === 3 && a.m15Hatch) ? 10 : 0),
            Precision: PRECISION_POINTS[a.precisionTokens] || 0
        };
    }

    // Returns { total, byMission, errors }. An unanswered question counts as its first option
    // (the workbook pre-ticks the first button), except a `required` one, which is an error.
    // Answers must be whole numbers, or strings of digits; total is null on any error.
    function scoreSheet(answers) {
        answers = answers || {};
        const a = {};
        const errors = [];
        Object.keys(QUESTIONS).forEach(id => {
            const q = QUESTIONS[id];
            const raw = answers[id];
            if (raw === undefined || raw === null || raw === '') {
                if (q.required) errors.push(q.text + ': choose an answer');
                a[id] = 0;
                return;
            }
            const n = typeof raw === 'number' ? raw
                : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
            if (!Number.isInteger(n) || n < 0 || n >= q.options.length) {
                errors.push(q.text + ': ' + (typeof raw === 'object' ? 'that' : '"' + String(raw) + '"') + ' is not one of the choices');
                a[id] = 0;
                return;
            }
            a[id] = n;
        });
        const byMission = missionPoints(a);
        const total = Object.keys(byMission).reduce((sum, k) => sum + byMission[k], 0);
        return { total: errors.length ? null : total, byMission, errors };
    }

    return { MISSIONS, scoreSheet };
});
