/** The one source of pixel glyphs for the renderer and resource plugin views: row strings,
 * `X` = lit pixel. 8×8 is the status and small-control size; 12×12 is the UI and item-type size. */
export const PIXEL_GLYPHS = {
  8: {
    check: ['........', '.......X', '......XX', 'X....XX.', 'XX..XX..', '.XXXX...', '..XX....', '........'],
    close: ['XX....XX', '.XX..XX.', '..XXXX..', '...XX...', '..XXXX..', '.XX..XX.', 'XX....XX', '........'],
    moon: ['..XXXX..', '.XXX....', 'XXX.....', 'XXX.....', 'XXX.....', 'XXXX...X', '.XXXXXX.', '..XXXX..'],
    /** Marks text a summary model wrote. */
    pen: ['.....XX.', '....X.XX', '...XXXX.', '..XXXX..', '.XXXX...', '.XXX....', 'X.......', '........'],
    /** Needs me tiers (STATE-02): one silhouette each, the "!" cut out so the mark is a single colour. */
    asking: ['...XX...', '..X..X..', '.XX..XX.', 'XXX..XXX', 'XXXXXXXX', '.XX..XX.', '..XXXX..', '...XX...'],
    'my-turn': ['...XX...', '...XX...', '..X..X..', '..X..X..', '.XX..XX.', '.XXXXXX.', 'XXX..XXX', 'XXXXXXXX'],
    finished: ['........', '........', '..XXXX..', '..XXXX..', '..XXXX..', '..XXXX..', '........', '........'],
    bang: ['...XX...', '...XX...', '...XX...', '...XX...', '...XX...', '........', '...XX...', '...XX...'],
    alert: ['...XX...', '..X..X..', '..XXXX..', '.X.XX.X.', '.X.XX.X.', 'X......X', 'X..XX..X', 'XXXXXXXX'],
    undo: ['..X.....', '.XX.....', 'XXXXXXX.', '.XX....X', '..X....X', '.......X', '.XXXXXX.', '........'],
    info: ['...XX...', '........', '..XXX...', '...XX...', '...XX...', '...XX...', '..XXXX..', '........'],
    search: ['.XXXX...', 'X....X..', 'X....X..', 'X....X..', '.XXXX...', '....XX..', '.....XX.', '......XX'],
    chevron: ['........', '........', 'XX....XX', '.XX..XX.', '..XXXX..', '...XX...', '........', '........'],
    crosshair: ['...XX...', '...XX...', '........', 'XX.XX.XX', 'XX.XX.XX', '........', '...XX...', '...XX...'],
    grip: ['XX.XX...', 'XX.XX...', '........', 'XX.XX...', 'XX.XX...', '........', 'XX.XX...', 'XX.XX...'],
    more: ['........', '........', '........', 'XX.XX.XX', 'XX.XX.XX', '........', '........', '........'],
    'chevron-right': ['..XX....', '...XX...', '....XX..', '.....XX.', '.....XX.', '....XX..', '...XX...', '..XX....'],
    unlink: ['.XXX....', 'X...X...', 'X..X....', '.XX..X..', '..X..XX.', '....X..X', '...X...X', '....XXX.'],
    archive: ['XXXXXXXX', 'X......X', 'XXXXXXXX', '.X....X.', '.X.XX.X.', '.X....X.', '.X....X.', '.XXXXXX.'],
    'chevron-left': ['....XX..', '...XX...', '..XX....', '.XX.....', '.XX.....', '..XX....', '...XX...', '....XX..'],
    /** A pinned plot's sign. */
    pin: ['..XXXX..', '..XXXX..', '..XXXX..', '.XXXXXX.', 'XXXXXXXX', '...XX...', '...XX...', '...XX...'],
    sprout: ['XX....XX', 'X.X..X.X', '.XX..XX.', '...XX...', '...XX...', '...XX...', '..XXXX..', '........'],
    plus: ['...XX...', '...XX...', '...XX...', 'XXXXXXXX', 'XXXXXXXX', '...XX...', '...XX...', '...XX...'],
    /** A tilted four-point spark: offset arms keep it from reading as a plus at 9 px. */
    working: ['.....X..', '....X...', 'X..XX...', '.XXXXX..', '..XXXXX.', '...XX..X', '...X....', '..X.....'],
    minus: ['........', '........', '........', 'XXXXXXXX', 'XXXXXXXX', '........', '........', '........'],
    'tier-board': ['XXXXXXXX', 'XXXXXXXX', '........', 'XXX.XXXX', 'XXX.XXXX', 'XXX.XXXX', 'XXX.XXXX', '........'],
    'tier-icon': ['........', '.XXXXXX.', '.XXXXXX.', '.XXXXXX.', '.XXXXXX.', '.XXXXXX.', '.XXXXXX.', '........'],
    'tier-card': ['XXXXXXXX', 'X......X', 'X.XXXX.X', 'X......X', 'X.XX...X', 'X......X', 'XXXXXXXX', '........'],
    open: ['XXXXXXXX', 'X......X', 'X.XXXX.X', 'X.X..X.X', 'X.X..X.X', 'X.XXXX.X', 'X......X', 'XXXXXXXX'],
    external: ['....XXXX', '......XX', '.....X.X', 'XXX.X...', 'X..X...X', 'X......X', 'X......X', 'XXXXXXXX'],
    /** An agent that runs on a box: a two-unit machine with a light on each unit. */
    'box-cloud': ['........', '..XX....', '.X..XX..', 'X.....X.', 'X......X', '.XXXXXX.', '........', '........'],
    'on-box': ['XXXXXXXX', 'X......X', 'X.X....X', 'XXXXXXXX', 'X......X', 'X.X....X', 'XXXXXXXX', '........'],
    remote: ['..XXXXX.', '.....XX.', '....X.X.', '...X..X.', '..X.....', '.X......', 'X.......', '........'],
    undermap: ['XXXXXXXX', 'X.X..X.X', 'XX.XX.XX', 'X.X..X.X', 'X.X..X.X', 'XX.XX.XX', 'X.X..X.X', 'XXXXXXXX'],
    refresh: ['..XXXX.X', '.X....XX', 'X....XXX', 'X.......', 'X.......', 'X......X', '.X....X.', '..XXXX..'],
    inbox: ['.XXXXXX.', '.X....X.', 'X......X', 'X......X', 'XXX..XXX', 'X.XXXX.X', 'X......X', 'XXXXXXXX'],
    clock: ['..XXXX..', '.X..X.X.', 'X...X..X', 'X...XX.X', 'X......X', '.X....X.', '..XXXX..', '........'],
    'git-merge': ['XX......', 'XX......', '.X......', '.XX.....', '.X.XX...', '.X...XXX', 'XX...XXX', 'XX......'],
    'git-pull-request': ['........', '..XXXX..', '.X....X.', '.X....X.', '.X....X.', '.X....X.', '..XXXX..', '........'],
    message: ['XXXXXXXX', 'X......X', 'X.XXXX.X', 'X......X', 'XXXXXXXX', '.XX.....', '.X......', '........'],
    shield: ['XXXXXXXX', 'X......X', 'X..XX..X', 'X.XXXX.X', 'X..XX..X', '.X....X.', '..X..X..', '...XX...'],
    lock: ['..XXXX..', '.X....X.', '.X....X.', 'XXXXXXXX', 'XXX..XXX', 'XXX..XXX', 'XXXXXXXX', 'XXXXXXXX'],
    question: ['..XXXX..', '.XX..XX.', '.....XX.', '....XX..', '...XX...', '...XX...', '........', '...XX...'],
    partial: ['XXXXXXXX', 'X...XXXX', 'X...XXXX', 'X...XXXX', 'X...XXXX', 'X...XXXX', 'X...XXXX', 'XXXXXXXX'],
    unverified: ['XX.XX.XX', '........', 'X......X', 'X......X', '........', 'X......X', 'X......X', 'XX.XX.XX'],
    verified: ['XXXXXXXX', 'X......X', 'X.....XX', 'XX...X.X', 'X.X.X..X', 'X..X...X', 'X......X', 'XXXXXXXX'],
    send: ['X.......', 'XXX.....', 'X.XXX...', 'X...XXX.', 'X.XXX...', 'XXX.....', 'X.......', '........'],
    claude: ['...X....', '.X.X.X..', '..XXX...', 'XXXXXXX.', '..XXX...', '.X.X.X..', '...X....', '........'],
    codex: ['.XXXXX..', 'X.....X.', 'X.X...X.', 'X..X..X.', 'X.X...X.', 'X.....X.', '.XXXXX..', '........'],
    link: ['........', 'XXX..XXX', 'X.X..X.X', 'X.XXXX.X', 'X.X..X.X', 'XXX..XXX', '........', '........'],
    direct: ['........', '........', 'X......X', 'XXXXXXXX', 'X......X', '........', '........', '........'],
    pr: ['.X...XX.', 'XXX.X...', '.X..X...', '.X..X...', '.X...X..', '.X....X.', 'XXX..XXX', '.X...XXX'],
    spinner: ['..XXX...', '.X...X..', 'X.....X.', 'X.......', 'X.......', '.X......', '..X.....', '........'],
    warning: ['...XX...', '...XX...', '..XXXX..', '..X..X..', '.XX..XX.', '.X....X.', 'XX.XX.XX', 'XXXXXXXX'],
    cross: ['XX....XX', 'XXX..XXX', '.XXXXXX.', '..XXXX..', '..XXXX..', '.XXXXXX.', 'XXX..XXX', 'XX....XX'],
    pending: ['XXXXXXXX', 'X......X', 'X......X', 'X......X', 'X......X', 'X......X', 'X......X', 'XXXXXXXX'],
    dash: ['........', '........', '........', '.XXXXXX.', '.XXXXXX.', '........', '........', '........'],
    hourglass: ['XXXXXXXX', '.X....X.', '..XXXX..', '...XX...', '...XX...', '..X..X..', '.XXXXXX.', 'XXXXXXXX'],
    chart: ['X.......', 'X.....X.', 'X....X.X', 'X.X.X...', 'X..X....', 'X.......', 'XXXXXXXX', '........'],
    logs: ['XXXXXX..', '........', 'XXXXXXXX', '........', 'XXXX....', '........', 'XXXXXXX.', '........'],
    play: ['.X......', '.XX.....', '.XXX....', '.XXXX...', '.XXX....', '.XX.....', '.X......', '........'],
    gate: ['X......X', 'XXXXXXXX', 'X.X..X.X', 'X.X..X.X', 'XXXXXXXX', 'X......X', 'X......X', 'X......X'],
    auto: ['........', 'X...X...', 'XX..XX..', 'XXX.XXX.', 'XX..XX..', 'X...X...', '........', '........'],
    job: ['XXXXXXXX', 'X......X', 'X.XXXX.X', 'X......X', 'X.XXX..X', 'X......X', 'XXXXXXXX', '........'],
    /** The Advent calendar's marks (docs/advent-calendar.md); they go with the calendar. */
    'gift-small': ['.XX..XX.', 'X..XX..X', 'XXXXXXXX', 'X..XX..X', 'XXXXXXXX', '.X.XX.X.', '.X.XX.X.', '.XXXXXX.'],
    'snowflake-small': ['...XX...', '.X.XX.X.', '..XXXX..', 'XXXXXXXX', 'XXXXXXXX', '..XXXX..', '.X.XX.X.', '...XX...'],
    /** End of the Advent calendar's marks. */
    retry: ['...XXXX.', '..X....X', '.X......', 'XXX.....', '.X......', '..X....X', '...XXXX.', '........'],
    /** Messages queued for an agent, on its map card: two stacked message bubbles. */
    'queue-mark': ['..XXXXXX', '..X....X', 'XXXXXX.X', 'X....XXX', 'X....X..', 'XXXXXX..', '.X......', '........'],
    /** Send after this turn: a bar, then the send arrow. */
    'send-next': ['X..X....', 'X..XX...', 'X..X.X..', 'X..X..X.', 'X..X.X..', 'X..XX...', 'X..X....', '........'],
  },
  12: {
    close: ['............', '.XX......XX.', '.XX......XX.', '...XX..XX...', '...XX..XX...', '.....XX.....', '.....XX.....', '...XX..XX...', '...XX..XX...', '.XX......XX.', '.XX......XX.', '............'],
    terminal: ['............', 'XXXXXXXXXXXX', 'X..........X', 'X.X........X', 'X..X.......X', 'X...X......X', 'X..X.......X', 'X.X..XXXX..X', 'X..........X', 'X..........X', 'XXXXXXXXXXXX', '............'],
    message: ['............', 'XXXXXXXXXXXX', 'X..........X', 'X.XXXXXXXX.X', 'X..........X', 'X.XXXXX....X', 'X..........X', 'XXXXXXXXXXXX', '.XX.........', '.X..........', '............', '............'],
    messages: ['............', 'XXXXXXXX....', 'X......X....', 'X.XXXX.XXXXX', 'X......X...X', 'XXXXXXXX...X', '.XX.X......X', '.X..X......X', '....XXXXXXXX', '.........XX.', '..........X.', '............'],
    'git-pull-request': ['............', '.XXX...X....', '.X.X..XXXX..', '.XXX...X..X.', '..X.......X.', '..X.......X.', '..X.......X.', '..X.......X.', '.XXX.....XXX', '.X.X.....X.X', '.XXX.....XXX', '............'],
    'git-merge': ['............', '.XXX........', '.X.X........', '.XXX........', '..XX........', '..X.X.......', '..X..X...XXX', '..X...XXXX.X', '.XXX.....XXX', '.X.X........', '.XXX........', '............'],
    folder: ['............', '............', '.XXXX.......', '.X...X......', '.X....XXXXX.', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '.XXXXXXXXXX.', '............', '............'],
    sparkles: ['............', '.........X..', '........XXX.', '....X....X..', '....X.......', '...XXX......', '.XXXXXXX....', '...XXX......', '....X....X..', '....X...XXX.', '.........X..', '............'],
    /** Move to plot: a plot is a garden patch. */
    sprout: ['............', '.XXX....XXX.', '.X..X..X..X.', '.X..X..X..X.', '..XX.XX.XX..', '.....XX.....', '.....XX.....', '.....XX.....', '.....XX.....', '..XXXXXXXX..', '............', '............'],
    grid: ['............', '.XXXX..XXXX.', '.X..X..X..X.', '.X..X..X..X.', '.XXXX..XXXX.', '............', '............', '.XXXX..XXXX.', '.X..X..X..X.', '.X..X..X..X.', '.XXXX..XXXX.', '............'],
    server: ['.XXXXXXXXXX.', '.X........X.', '.X.X..XXX.X.', '.X........X.', '.XXXXXXXXXX.', '............', '.XXXXXXXXXX.', '.X........X.', '.X.X..XXX.X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    link: ['............', '............', '............', '.XXX....XXX.', 'X...X..X...X', 'X...XXXX...X', 'X...XXXX...X', 'X...X..X...X', '.XXX....XXX.', '............', '............', '............'],
    unlink: ['............', '....X..X....', '.....XX.....', 'XXXX....XXXX', 'X..X....X..X', 'X..XX..XX..X', 'X..X....X..X', 'XXXX....XXXX', '.....XX.....', '....X..X....', '............', '............'],
    globe: ['............', '....XXXX....', '..XXX..XXX..', '..X.X..X.X..', '.XXXXXXXXXX.', '.X..X..X..X.', '.X..X..X..X.', '.XXXXXXXXXX.', '..X.X..X.X..', '..XXX..XXX..', '....XXXX....', '............'],
    square: ['............', '.XXXXXXXXXX.', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    'square-check': ['............', '.XXXXXXXXXX.', '.X........X.', '.X........X.', '.X......X.X.', '.X.....XX.X.', '.X.X..XX..X.', '.X.XXXX...X.', '.X..XX....X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    check: ['............', '............', '..........XX', '.........XX.', '........XX..', 'XX.....XX...', '.XX...XX....', '..XX.XX.....', '...XXX......', '....X.......', '............', '............'],
    settings: ['............', '.....XX.....', '..XX.XX.XX..', '..XXXXXXXX..', '...XX..XX...', 'XXXX....XXXX', 'XXXX....XXXX', '...XX..XX...', '..XXXXXXXX..', '..XX.XX.XX..', '.....XX.....', '............'],
    file: ['............', '..XXXXX.....', '..X...XX....', '..X...X.X...', '..X...XXXX..', '..X......X..', '..X.XXXX.X..', '..X......X..', '..X.XXX..X..', '..X......X..', '..XXXXXXXX..', '............'],
    search: ['............', '...XXXX.....', '..X....X....', '.X......X...', '.X......X...', '.X......X...', '.X......X...', '..X....X....', '...XXXXXX...', '........XX..', '.........XX.', '............'],
    workflow: ['............', '.XXXX.......', '.X..X.......', '.X..XXXXXX..', '.XXXX....X..', '.........X..', '.........X..', '.......XXXX.', '.......X..X.', '.......X..X.', '.......XXXX.', '............'],
    video: ['............', '.XXXXXXXXXX.', '.X........X.', '.X..X.....X.', '.X..XX....X.', '.X..XXX...X.', '.X..XXX...X.', '.X..XX....X.', '.X..X.....X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    bookmark: ['............', '..XXXXXXXX..', '..X......X..', '..X......X..', '..X......X..', '..X......X..', '..X......X..', '..X......X..', '..X..XX..X..', '..X.X..X.X..', '..XX....XX..', '............'],
    circle: ['............', '....XXXX....', '..XX....XX..', '..X......X..', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '..X......X..', '..XX....XX..', '....XXXX....', '............'],
    'circle-dashed': ['............', '....XXXX....', '............', '..X......X..', '.X........X.', '............', '............', '.X........X.', '..X......X..', '............', '....XXXX....', '............'],
    'circle-dot': ['............', '....XXXX....', '..XX....XX..', '..X......X..', '.X........X.', '.X...XX...X.', '.X...XX...X.', '.X........X.', '..X......X..', '..XX....XX..', '....XXXX....', '............'],
    open: ['............', '.XXXXXXXXXX.', '.X........X.', '.X.XXXXXX.X.', '.X.X....X.X.', '.X.X....X.X.', '.X.X....X.X.', '.X.X....X.X.', '.X.XXXXXX.X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    copy: ['............', '....XXXXXXX.', '....X.....X.', '.XXXXXXX..X.', '.X.....X..X.', '.X.....X..X.', '.X.....X..X.', '.X.....XXXX.', '.X.....X....', '.X.....X....', '.XXXXXXX....', '............'],
    external: ['............', '.......XXXX.', '.........XX.', '........X.X.', '.XXXX..X..X.', '.X....X.....', '.X...X......', '.X..X.....X.', '.X........X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    refresh: ['............', '....XXXX.X..', '..XX....XX..', '.X.....XXX..', '.X..........', 'X...........', 'X..........X', '.X........X.', '.X........X.', '..XX....XX..', '....XXXX....', '............'],
    undermap: ['............', '.....XX.....', '.....XX.....', '.....XX.....', '..XX.XX.XX..', '...XXXXXX...', '....XXXX....', '.....XX.....', '............', 'XXXXXXXXXXXX', 'X.X.X.X.X.X.', '............'],
    archive: ['............', 'XXXXXXXXXXXX', 'X..........X', 'XXXXXXXXXXXX', '.X........X.', '.X..XXXX..X.', '.X........X.', '.X........X.', '.X........X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    plus: ['............', '.....XX.....', '.....XX.....', '.....XX.....', '.....XX.....', '.XXXXXXXXXX.', '.XXXXXXXXXX.', '.....XX.....', '.....XX.....', '.....XX.....', '.....XX.....', '............'],
    minus: ['............', '............', '............', '............', '............', '.XXXXXXXXXX.', '.XXXXXXXXXX.', '............', '............', '............', '............', '............'],
    inbox: ['............', '..XXXXXXXX..', '..X......X..', '.X........X.', '.X........X.', 'X..........X', 'XXXX....XXXX', 'X..XXXXXX..X', 'X..........X', 'X..........X', 'XXXXXXXXXXXX', '............'],
    'chevron-left': ['............', '............', '......XX....', '.....XX.....', '....XX......', '...XX.......', '...XX.......', '....XX......', '.....XX.....', '......XX....', '............', '............'],
    rocket: ['.....XX.....', '....X..X....', '...X....X...', '...X.XX.X...', '...X.XX.X...', '...X....X...', '..XX....XX..', '.X.X....X.X.', '.X.XXXXXX.X.', '.XX..XX..XX.', '.....XX.....', '............'],
    box: ['............', '...XXXXXXXX.', '..X......XX.', '.XXXXXXXX.X.', '.X......X.X.', '.X......X.X.', '.X......X.X.', '.X......X.X.', '.X......XX..', '.XXXXXXXX...', '............', '............'],
    remote: ['............', '....XXXXXX..', '........XX..', '.......X.X..', '......X..X..', '.....X......', '....X.......', '...X........', '..X.........', '.X..........', '............', '............'],
    clock: ['............', '....XXXX....', '..XX....XX..', '..X..X...X..', '.X...X....X.', '.X...X....X.', '.X...XXX..X.', '.X........X.', '..X......X..', '..XX....XX..', '....XXXX....', '............'],
    agent: ['............', '.....XX.....', '.....XX.....', '.XXXXXXXXXX.', '.X........X.', 'XX.XX..XX.XX', 'XX.XX..XX.XX', '.X........X.', '.X..XXXX..X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    /** The Advent calendar's glyphs (docs/advent-calendar.md section 4); they go with the calendar. */
    gift: ['............', '..XX....XX..', '..X.X..X.X..', '....XXXX....', 'XXXXXXXXXXXX', 'X....XX....X', 'XXXXXXXXXXXX', '.X...XX...X.', '.X...XX...X.', '.X...XX...X.', '.XXXXXXXXXX.', '............'],
    tree: ['............', '.....XX.....', '....X..X....', '...X....X...', '....X..X....', '...X....X...', '..X......X..', '...X....X...', '..X......X..', '.XXXXXXXXXX.', '.....XX.....', '............'],
    snowman: ['............', '.....XX.....', '....X..X....', '....X..X....', '.....XX.....', '....X..X....', '...X....X...', '..X......X..', '..X......X..', '...X....X...', '....XXXX....', '............'],
    poem: ['............', '.XXXXXXX....', '.X.....XX...', '.X.....X.X..', '.X.XXX.XXXX.', '.X........X.', '.X.XXXXXX.X.', '.X........X.', '.X.XXXXX..X.', '.X........X.', '.XXXXXXXXXX.', '............'],
    cup: ['............', '...X..X.....', '....X..X....', '...X..X.....', '............', '.XXXXXXXX...', '.X......XXX.', '.X......X.X.', '.X......XXX.', '..XXXXXX....', '.XXXXXXXXX..', '............'],
    'tic-tac-toe': ['............', '....X..X....', '....X..X....', '....X..X....', '.XXXXXXXXXX.', '....X..X....', '....X..X....', '.XXXXXXXXXX.', '....X..X....', '....X..X....', '....X..X....', '............'],
    mitten: ['............', '...XXXXX....', '..XXXXXXX...', '..XXXXXXX...', '..XXXXXXX.X.', '..XXXXXXXXXX', '..XXXXXXXXXX', '..XXXXXXXXX.', '..XXXXXXXX..', '............', '..XXXXXXXX..', '............'],
    'fortune-cookie': ['............', '............', '....XXXX....', '..XX....XX..', '.X........X.', 'X..........X', 'X....XX....X', 'X...X..X...X', '.X.X....X.X.', '..X......X..', '............', '............'],
    'memory-cards': ['............', '.XXXXXX.....', '.X....X.....', '.X..XXXXXXX.', '.X..X.....X.', '.X..X..X..X.', '.X..X.XXX.X.', '.XXXX..X..X.', '....X.....X.', '....X.....X.', '....XXXXXXX.', '............'],
    star: ['............', '.....XX.....', '.....XX.....', '....XXXX....', 'XXXXXXXXXXXX', '.XXXXXXXXXX.', '..XXXXXXXX..', '...XXXXXX...', '..XXXXXXXX..', '..XXX..XXX..', '.XX......XX.', '............'],
    bauble: ['............', '.....XX.....', '....XXXX....', '...XXXXXX...', '..XXXXXXXX..', '.XXXXXXXXXX.', '.XX.XXXX.XX.', '.XXXXXXXXXX.', '.XXXXXXXXXX.', '..XXXXXXXX..', '...XXXXXX...', '............'],
    snowflake: ['............', '.....XX.....', '..X..XX..X..', '...X.XX.X...', '....XXXX....', '.XXXX..XXXX.', '.XXXX..XXXX.', '....XXXX....', '...X.XX.X...', '..X..XX..X..', '.....XX.....', '............'],
    candle: ['............', '.....XX.....', '....X..X....', '.....XX.....', '....XXXX....', '....X..X....', '....X..X....', '....X..X....', '....X..X....', '..XXXXXXXX..', '.XXXXXXXXXX.', '............'],
    sled: ['............', '..........X.', '..........X.', 'X.........X.', 'XX.......XX.', 'X.XXXXXXX.X.', 'X........X..', '.XXXXXXXXX..', '..X.....X...', 'XXXXXXXXXXX.', '..........XX', '............'],
    /** The play gifts (Days 14 and 16): the cocoa cup's second steam frame, and the raccoon of the morning stretch. */
    'cup-steam': ['............', '....X..X....', '...X..X.....', '....X..X....', '............', '.XXXXXXXX...', '.X......XXX.', '.X......X.X.', '.X......XXX.', '..XXXXXX....', '.XXXXXXXXX..', '............'],
    raccoon: ['............', '.XX......XX.', '.X.X....X.X.', '.XXXXXXXXXX.', 'X..........X', 'X.XXX..XXX.X', 'X.X.X..X.X.X', 'X.XXX..XXX.X', '.X...XX...X.', '..X......X..', '...XXXXXX...', '............'],
    /** End of the Advent calendar's glyphs. */
    bell: ['.....XX.....', '....XXXX....', '...X....X...', '..X......X..', '..X......X..', '..X......X..', '..X......X..', '.X........X.', '.X........X.', 'XXXXXXXXXXXX', '.....XX.....', '............'],
    bang: ['............', '....XXXX....', '....XXXX....', '....XXXX....', '....XXXX....', '.....XX.....', '.....XX.....', '.....XX.....', '............', '.....XX.....', '.....XX.....', '............'],
    alert: ['............', '.....XX.....', '.....XX.....', '....X..X....', '....X..X....', '...X.XX.X...', '...X.XX.X...', '..X..XX..X..', '..X......X..', '.X...XX...X.', '.XXXXXXXXXX.', '............'],
    /** The on call item: a raccoon's masked face, drawn in filled areas because the mask does not read in one-pixel strokes. */
    'raccoon-mask': ['............', 'XXX......XXX', 'X.XXXXXXXX.X', 'XX........XX', 'X..........X', 'X.XXX..XXX.X', 'XXX.X..X.XXX', 'XXXX....XXXX', 'X....XX....X', '.X........X.', '..XXXXXXXX..', '............'],
    /** Messages queued for an agent: one message in front of another. */
    'subagent-out': ['............', '.........X..', '........X.X.', 'XXXXXX...X..', 'X......XXXXX', 'X........X..', 'X........X..', 'X.......X.X.', 'X......X...X', 'X....X......', 'XXXXXX......', '............'],
    queue: ['............', '...XXXXXXXX.', '...X......X.', 'XXXXXXXX..X.', 'X......X..X.', 'X.XXXX.X..X.', 'X......XXXX.', 'X.XXX..X....', 'XXXXXXXX....', '.XX.........', '.X..........', '............'],
    /** The pointer while Ctrl and Alt are held over the map (AGENT-COFFEE-01): a full cup, the cup tipped at the click,
     * and the same cup empty until the next one may go. */
    'coffee-steaming': ['............', '...X..X.....', '....X..X....', '...X..X.....', '............', '.XXXXXXX....', '.XXXXXXXXX..', '.XXXXXXX.X..', '.XXXXXXXXX..', '.XXXXXXX....', '..XXXXX.....', '............'],
    'coffee-tipped': ['............', '.....XX.....', '....XXXX....', '...XXXXXX...', '..XXXXXXX.X.', '..XXXXXXXXX.', '.XXXXXXXX...', '.X..XXXX....', 'X....XX.....', 'X...........', '.X..........', '............'],
    'coffee-empty': ['............', '............', '............', '............', '............', '.XXXXXXX....', '.X.....XXX..', '.XXXXXXX.X..', '.XXXXXXXXX..', '.XXXXXXX....', '..XXXXX.....', '............'],
  },
} satisfies Record<8 | 12, Record<string, string[]>>;
export type GlyphSize = keyof typeof PIXEL_GLYPHS;
export type GlyphName<Size extends GlyphSize = 8> = keyof typeof PIXEL_GLYPHS[Size];

/** One `M x y h1v1h-1z` square per lit pixel; draw with `shape-rendering: crispEdges`. */
export const glyphPath = (rows: readonly string[]) => rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === 'X' ? [`M${x} ${y}h1v1h-1z`] : [])).join('');

/** An 8×8 glyph as an SVG data URI for a CSS mask: the colour comes from the masked element. */
export const pixelGlyphMask = (name: GlyphName) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><path d="${glyphPath(PIXEL_GLYPHS[8][name])}"/></svg>`)}")`;

/** The DOM form of the renderer's `PixelGlyph` for plugin views: an 8×8 glyph in `currentColor`, decorative. */
export function pixelGlyphElement(document: Document, name: GlyphName, className = 'act-glyph') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('class', className); svg.setAttribute('data-glyph', name); svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '-.5 -.5 9 9'); svg.setAttribute('shape-rendering', 'crispEdges');
  path.setAttribute('fill', 'currentColor'); path.setAttribute('d', glyphPath(PIXEL_GLYPHS[8][name]));
  svg.append(path);
  return svg;
}
