import type { CefrLevel, Scenario, ScenarioCategory } from '../types';

export interface LevelConfig {
  id: CefrLevel;
  label: string;
  badge: string;
  description: string;
  recommendedRate: number;
}

export const LEVEL_CONFIGS: LevelConfig[] = [
  {
    id: 'A2-B1',
    label: 'A2 – B1 (Cơ bản)',
    badge: 'Tốc độ ~0.85x',
    description: 'Từ vựng thông dụng, câu ngắn gọn, AI dẫn dắt thân thiện và dễ theo kịp.',
    recommendedRate: 0.85,
  },
  {
    id: 'B1-B2',
    label: 'B1 – B2 (Trung cấp)',
    badge: 'Tốc độ ~1.0x',
    description: 'Dùng idiom/phrasal verb phổ biến, hỏi đào sâu tự nhiên như đời thực.',
    recommendedRate: 1.0,
  },
  {
    id: 'C1+',
    label: 'C1+ (Nâng cao)',
    badge: 'Tốc độ ~1.08x',
    description: 'Sắc thái tinh tế, chủ động phản biện và chất vấn chiều sâu lập luận.',
    recommendedRate: 1.08,
  },
];

export const CATEGORY_LABELS: Record<ScenarioCategory, { title: string; short: string }> = {
  daily: { title: 'Giao tiếp đời sống & Du lịch', short: 'Đời sống' },
  work: { title: 'Công việc, Phỏng vấn & Đàm phán', short: 'Công việc' },
  debate: { title: 'Tranh biện & Tư duy phản biện', short: 'Tranh biện' },
  exam: { title: 'Luyện thi nói (IELTS / TOEIC)', short: 'Luyện thi' },
  custom: { title: 'Kịch bản tự tạo của bạn', short: 'Tự tạo' },
};

export const ATTITUDE_LABELS: Record<Scenario['attitude'], string> = {
  friendly: 'Thân thiện',
  professional: 'Chuyên nghiệp',
  strict: 'Khó tính / hay hỏi vặn',
  humorous: 'Hài hước',
};

export const BUILTIN_SCENARIOS: Scenario[] = [
  // 1. Giao tiếp đời sống & Du lịch (3 tình huống)
  {
    id: 'daily-hotel-checkin',
    category: 'daily',
    title: 'Xử lý sự cố nhận phòng khách sạn',
    description: 'Phòng bạn đặt bị nhầm hạng và máy lạnh gặp trục trặc. Hãy thương lượng với lễ tân để được đổi phòng phù hợp.',
    aiRole: 'Front Desk Receptionist at a busy 4-star hotel in London',
    userRole: 'Tired international traveler checking in after a long flight',
    contextGoal:
      'The guest booked a quiet deluxe room with a city view, but the system shows a standard street-facing room with a noisy AC. Handle the complaint realistically while requiring the guest to explain clearly and negotiate politely.',
    attitude: 'professional',
  },
  {
    id: 'daily-cafe-smalltalk',
    category: 'daily',
    title: 'Trò chuyện làm quen tại quán cà phê',
    description: 'Bắt chuyện tự nhiên với một người bản xứ thân thiện đang ngồi cạnh bạn ở quán cà phê cuối tuần.',
    aiRole: 'Friendly local barista and photography enthusiast on break at a Melbourne cafe',
    userRole: 'Traveler or newcomer visiting the neighborhood',
    contextGoal:
      'Engage in relaxed, authentic small talk about coffee, travel stories, local life, and hobbies. Keep the conversation warm and flowing naturally.',
    attitude: 'friendly',
  },
  {
    id: 'daily-product-return',
    category: 'daily',
    title: 'Khiếu nại và đổi trả sản phẩm lỗi',
    description: 'Tai nghe bạn mua tuần trước bị rè một bên nhưng nhân viên cửa hàng khá nguyên tắc về hóa đơn và chính sách.',
    aiRole: 'Store Supervisor at an electronics retail shop following strict store return policy',
    userRole: 'Customer returning defective wireless headphones bought 10 days ago without the original box',
    contextGoal:
      'Push back gently with policy questions (receipt, box, warranty) so the customer must explain the defect clearly, stay calm, and persuade you to approve a replacement or refund.',
    attitude: 'strict',
  },

  // 2. Công việc, Phỏng vấn & Đàm phán (3 tình huống)
  {
    id: 'work-hr-interview',
    category: 'work',
    title: 'Phỏng vấn tuyển dụng với HR sắc sảo',
    description: 'Trả lời câu hỏi tình huống, điểm yếu và kỳ vọng lương với một nhà tuyển dụng chuyên nghiệp hay hỏi vặn.',
    aiRole: 'Sharp Senior Talent Acquisition Lead interviewing for a key role at a global tech company',
    userRole: 'Job candidate applying for the position',
    contextGoal:
      'Ask realistic behavioral and career questions (past failures, impact metrics, salary expectations). Probe vague answers and ask for concrete examples.',
    attitude: 'strict',
  },
  {
    id: 'work-partner-negotiation',
    category: 'work',
    title: 'Đàm phán giá và tiến độ với đối tác nước ngoài',
    description: 'Khách hàng muốn giảm 20% ngân sách và rút ngắn tiến độ giao hàng. Hãy bảo vệ giá trị và tìm điểm thỏa hiệp.',
    aiRole: 'Procurement Director of an international client company negotiating a software/service contract',
    userRole: 'Account Manager / Project Lead defending scope, pricing, and realistic timeline',
    contextGoal:
      'Push for a lower price and faster delivery deadline while being open to smart trade-offs (phased delivery, reduced scope, longer contract term).',
    attitude: 'professional',
  },
  {
    id: 'work-manager-defense',
    category: 'work',
    title: 'Báo cáo và bảo vệ phương án trước quản lý khó tính',
    description: 'Trình bày đề xuất cải tiến quy trình trước sếp trực tiếp vốn hay nghi ngờ rủi ro và chi phí.',
    aiRole: 'Skeptical Operations Director reviewing a team member proposal during a 1-on-1 meeting',
    userRole: 'Team member pitching a new workflow or tool change that requires budget and time',
    contextGoal:
      'Challenge ROI, implementation risks, and team adoption. Reward clear structured arguments backed by data or phased pilot ideas.',
    attitude: 'strict',
  },

  // 3. Tranh biện & Tư duy phản biện (3 tình huống)
  {
    id: 'debate-ai-teachers',
    category: 'debate',
    title: 'AI có nên thay thế giáo viên không?',
    description: 'Tranh luận trực diện với đối thủ sắc bén về vai trò của AI và con người trong giáo dục tương lai.',
    aiRole: 'Sharp debate opponent arguing strongly that AI tutors can outperform traditional teachers at scale',
    userRole: 'Debater defending their stance with logical reasoning and real-world evidence',
    contextGoal:
      'Challenge logical fallacies, ask tough counter-questions about cost, personalization, empathy, and equity. Keep each turn focused and intellectually engaging.',
    attitude: 'strict',
  },
  {
    id: 'debate-remote-vs-office',
    category: 'debate',
    title: 'Làm việc từ xa vs tại văn phòng',
    description: 'Bảo vệ quan điểm của bạn về mô hình làm việc hiệu quả nhất trước một giám đốc ủng hộ làm việc tại văn phòng.',
    aiRole: 'Articulate debate opponent advocating for full-time in-office collaboration and culture',
    userRole: 'Debater arguing your perspective on remote, hybrid, or office work',
    contextGoal:
      'Point out weaknesses in the user arguments (mentorship, spontaneous innovation, burnout, accountability) and press for nuanced solutions.',
    attitude: 'strict',
  },
  {
    id: 'debate-economy-vs-environment',
    category: 'debate',
    title: 'Tăng trưởng kinh tế vs bảo vệ môi trường',
    description: 'Các nước đang phát triển nên ưu tiên tăng trưởng nhanh hay cắt giảm phát thải trước? Tranh luận đa chiều.',
    aiRole: 'Policy analyst debate opponent questioning idealistic climate or growth claims with tough trade-offs',
    userRole: 'Panel speaker defending a balanced or prioritized policy stance',
    contextGoal:
      'Expose hidden trade-offs (jobs, energy security, climate damage, global fairness) and push the user to defend their position with concrete reasoning.',
    attitude: 'strict',
  },

  // 4. Luyện thi nói (IELTS / TOEIC)
  {
    id: 'exam-ielts-full',
    category: 'exam',
    title: 'Giám khảo IELTS Speaking (Part 1 → 2 → 3)',
    description: 'Trải nghiệm thi nói IELTS liền mạch 3 phần, có thẻ Cue Card Part 2 và đồng hồ chuẩn bị 1 phút tùy chọn.',
    aiRole: 'Certified IELTS Speaking Examiner conducting a realistic full test (Part 1, Part 2 Cue Card, Part 3)',
    userRole: 'IELTS Speaking test candidate',
    contextGoal:
      'Conduct Part 1 warm-up (2-3 questions), then smoothly move to Part 2 using the cue card topic, then move to abstract Part 3 follow-up questions. Stay formal, neutral, and time-conscious.',
    attitude: 'professional',
    examType: 'ielts',
    ieltsCueCard: {
      topic: 'Describe a difficult decision you made that had a positive result.',
      bullets: [
        'What the decision was and when you made it',
        'Why it was difficult to make',
        'How you made the choice',
        'And explain why the outcome turned out to be positive',
      ],
    },
  },
  {
    id: 'exam-toeic-speaking',
    category: 'exam',
    title: 'Giám khảo TOEIC Speaking (Tình huống & Quan điểm)',
    description: 'Luyện phản xạ giải quyết tình huống công sở và trình bày quan điểm mạch lạc theo chuẩn TOEIC Speaking.',
    aiRole: 'Official TOEIC Speaking Examiner giving practical workplace scenario prompts and opinion tasks',
    userRole: 'TOEIC Speaking test taker',
    contextGoal:
      'Present a concise workplace problem to resolve (e.g., missed shipment or scheduling conflict), then follow with a structured opinion question on professional habits.',
    attitude: 'professional',
    examType: 'toeic',
  },
];
