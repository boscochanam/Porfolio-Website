
const valorantProfile = 'https://tracker.gg/valorant/profile/riot/Fazbear%231983/overview';

export const site = {
  name: 'Bosco Chanam',
  role: 'AI/ML Engineer',
  timeZone: 'Asia/Kolkata',
  zoneLabel: 'Pune, GMT+5:30',
  title: 'Bosco Chanam · AI/ML Engineer',
  description:
    'AI/ML engineer at Bharat Forge in Pune. I build computer vision for NVIDIA Jetson edge devices, robotics software on ROS 2, and AI agents.',
  ogDescription: 'Edge computer vision on NVIDIA Jetson, robotics on ROS 2, and AI agents. AI/ML engineer at Bharat Forge, Pune.',
  ogImageAlt: 'Bosco Chanam, AI/ML engineer: edge vision, robotics and AI agents.',
  ogImage: '/og.jpg',
  avatar: '/assets/avatar.webp',

  intro: [
    "I’m an AI/ML engineer at [[bharatforge|Bharat Forge]], one of the world’s largest forging companies. I build computer vision that checks factory work as it happens. It’s rolling out to **10+ edge stations** on [[nvidia|Jetson]], and I’m the primary inventor on its patent.",
    'I also own the software platform for a robotic bin-picking cell built on [[ros|ROS 2]], and I’m learning robot simulation in [[nvidia|Isaac Sim]].',
    'At home I run Clawsco, my fork of [[nous|Hermes Agent|https://github.com/NousResearch/hermes-agent]], and I build with [[claude|Claude Code]], [[openai|Codex]], [[cursor|Cursor]] and [[opencode|opencode]].',
    `Away from the screen, I love movies and making videos. I log what I watch on [[letterboxd|Letterboxd|https://letterboxd.com/boscochanam]] and post on [[youtube|YouTube|https://www.youtube.com/@boscochanam]]. I also play [[valorant|Valorant|${valorantProfile}]] and [[deadlock|Deadlock]].`,
    '**Fun fact:** Cameo at: [[wikipedia||https://en.wikipedia.org/wiki/North_American_Manipur_Association#24th_Annual_Convention_(2015):~:text=Bosco%20Chanam]]',
  ],
};

export const sky = {
  scene: 'earth',
  palette: '',
};

export const links = {
  email: 'boscochanam@gmail.com',
  github: 'https://github.com/boscochanam',
  linkedin: 'https://www.linkedin.com/in/boscochanam',
  x: 'https://x.com/boscochanam',
  xHandle: '@boscochanam',
  youtube: 'https://www.youtube.com/@boscochanam',
  letterboxd: 'https://letterboxd.com/boscochanam',
  valorant: valorantProfile,
};

export const experience = [
  {
    org: 'Bharat Forge',
    brand: 'bharatforge',
    span: 'Aug 2024 – Present',
    roles: [
      {
        dates: ['Aug 2025', 'Present'],
        title: 'AI/ML Engineer',
        meta: 'Full-time · Pune',
        note: 'Edge computer vision, robotics software and the team’s GPU platform.',
        points: [
          'Built the edge computer-vision system as it moved from prototype to 10+ NVIDIA Jetson stations on the shop floor.',
          'Primary inventor on the system’s patent; built the vision pipeline and deployed it to edge hardware.',
          'Own the ROS 2 software platform for a robotic bin-picking cell, and the team’s shared GPU platform.',
          'Received Bharat Forge’s Excellence Award for AI Innovation.',
        ],
      },
      {
        dates: ['Aug 2024', 'Jul 2025'],
        title: 'AI/ML Engineer Intern',
        meta: 'Full-year placement · Pune',
        points: [
          'Built and benchmarked computer-vision models for factory inspection.',
          'Turned research experiments into deployable edge pipelines on NVIDIA Jetson.',
        ],
      },
    ],
  },
  {
    org: 'Symbiosis Centre for Applied AI',
    brand: 'symbiosis',
    span: 'Jul 2023 – Dec 2025',
    roles: [{
      dates: ['Jul 2023', 'Dec 2025'],
      title: 'Researcher',
      meta: 'Pune',
      points: [
        'First author on a hand-drawn schematic-to-netlist paper; the vision pipeline reaches wire-extraction F1 0.973 on a human-verified benchmark.',
        'Co-authored a benchmarking study of LLMs against domain-specific architectures for text summarization (IJFIS 2025).',
      ],
    }],
  },
];

export const education = { brand: 'symbiosis', degree: 'B.Tech, Computer Science & Engineering', school: 'Symbiosis Institute of Technology' };

export const tools = [
  {
    group: 'Edge & ML',
    items: [
      ['NVIDIA Jetson', 'nvidia'], ['TensorRT', 'nvidia'], ['Isaac Sim', 'nvidia'], ['PyTorch', 'pytorch'],
      ['OpenCV', 'opencv'], ['ROS 2', 'ros'], ['Docker', 'docker'], ['Kubernetes', 'kubernetes'],
    ],
  },
  {
    group: 'AI',
    items: [
      ['Claude Code', 'claude'], ['Codex', 'openai'], ['Cursor', 'cursor'], ['opencode', 'opencode'],
      ['Hermes Agent', 'nous'], ['Gemini', 'gemini'],
    ],
  },
  {
    group: 'Other',
    items: [
      ['Python', 'python'], ['FastAPI', 'fastapi'], ['PostgreSQL', 'postgresql'], ['React', 'react'],
      ['DaVinci Resolve', 'resolve'], ['Home Assistant', 'homeassistant'], ['Obsidian', 'obsidian'],
    ],
  },
] as const;

type BackgroundItem = {
  title: string;
  meta: string;
  icon?: string;
  url?: string;
};

export const background: { papers: BackgroundItem[]; recognition: BackgroundItem[] } = {
  papers: [
    { title: 'From Hand-Drawn Schematics to Structural Circuit Netlists', meta: 'First author · manuscript' },
    {
      title: 'Optimizing Text Summarization: Benchmarking LLMs vs Domain Specialized Architectures',
      meta: 'Co-author · IJFIS',
      url: 'https://doi.org/10.5391/IJFIS.2025.25.3.364',
    },
  ],
  recognition: [
    {
      title: 'Excellence Award for AI Innovation',
      meta: 'Bharat Forge',
      icon: 'bharatforge',
      url: 'https://www.linkedin.com/posts/boscochanam_ai-innovation-award-for-leading-the-development-activity-7446798246603218944-1PPc',
    },
    {
      title: 'Chosen to present our work to Union Home Minister Amit Shah',
      meta: 'Bharat Forge',
      icon: 'bharatforge',
      url: 'https://www.linkedin.com/posts/boscochanam_bharatforge-aiinmanufacturing-computervision-ugcPost-7531980455961747456-3TuK',
    },
    {
      title: 'Invited judge on a student project panel with members from Microsoft and Citi',
      meta: 'Symbiosis',
      icon: 'symbiosis',
      url: 'https://www.linkedin.com/posts/boscochanam_aiml-techleadership-sitpune-activity-7449714460757479425-9R34',
    },
    {
      title: 'Talk: “Role of AI in Shaping the Future of Youth”',
      meta: 'All India Radio',
      icon: 'air',
      url: 'https://youtu.be/VyjwdPrdTDg',
    },
    {
      title: 'Top 0.5% nationwide',
      meta: 'Flipkart Grid 5.0',
      icon: 'flipkart',
      url: 'https://www.linkedin.com/posts/boscochanam_flipkart-flipkartgrid-activity-7094267094971641857-JjBd',
    },
  ],
};

export const about = {
  copyright: '© 2026 Bosco Chanam',
};
