export const CHATBOT_LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt' }, { code: 'en', label: 'English' },
  { code: 'zh', label: '中文' }, { code: 'ja', label: '日本語' }, { code: 'ko', label: '한국어' },
] as const;
export type ChatbotLanguage = typeof CHATBOT_LANGUAGES[number]['code'];
export interface WorkingDay { day: number; enabled: boolean; start: string; end: string; }
export const WEEK_DAYS = [{day:1,label:'Thứ hai'},{day:2,label:'Thứ ba'},{day:3,label:'Thứ tư'},{day:4,label:'Thứ năm'},{day:5,label:'Thứ sáu'},{day:6,label:'Thứ bảy'},{day:0,label:'Chủ nhật'}];
export const DEFAULT_WORKING_HOURS: WorkingDay[] = WEEK_DAYS.map(({day})=>({day,enabled:true,start:'00:00',end:'00:00'}));
export const DOCUMENT_CATEGORIES = [
  {code:'handling',label:'Quy tắc xử lý',description:'Tình huống, hướng xử lý và phương án chuyển tiếp.'},
  {code:'general',label:'Thông tin chung',description:'Giới thiệu, địa chỉ, liên hệ và tiện ích của đơn vị.'},
  {code:'rooms',label:'Các hạng phòng',description:'Thông tin riêng cho từng hạng phòng, kèm hình ảnh.'},
  {code:'policies',label:'Chính sách, quy định',description:'Chính sách lưu trú, đặt phòng và các quy định áp dụng.'},
] as const;
export type DocumentCategory = typeof DOCUMENT_CATEGORIES[number]['code'];
export interface DocumentAsset { id:string; name:string; mime:string; size:number; }
export interface ChatbotDocument { id:string; category:DocumentCategory; title:string; content:string; assets:DocumentAsset[]; revision:number; updatedAt:string; updatedBy:string; }
export interface DocumentVersion extends ChatbotDocument { versionId:string; }
export interface TrialSummary { id:string; name:string; status:'ACTIVE'|'CLOSED'; createdBy:string; createdAt:string; lastActivityAt:string; expiresAt:string; closedAt:string|null; closedReason:'APPLIED'|'EXPIRED'|null; revision:number;chatboxUrl:string; }
export type PublicTrialInfo=Pick<TrialSummary,'id'|'name'|'status'|'expiresAt'>;
export interface ChatbotSettings {
  name: string;
  logoDataUrl: string | null;
  greeting: string;
  languages: ChatbotLanguage[];
  suggestedQuestions: string[];
  workingHours: WorkingDay[];
}
export const DEFAULT_CHATBOT_SETTINGS: ChatbotSettings = {
  name: 'CSKH Khách sạn', logoDataUrl: null,
  greeting: 'Gửi câu hỏi để bắt đầu trò chuyện. Nhắn “nv” để gặp nhân viên, “kt” để kết thúc hội thoại.',
  languages: ['vi'], suggestedQuestions: ['Giờ nhận và trả phòng?', 'Khách sạn có những dịch vụ nào?', 'Chính sách đặt phòng như thế nào?'],
  workingHours: DEFAULT_WORKING_HOURS,
};
export const SETTINGS_FIELD_LABELS: Record<keyof ChatbotSettings, string> = {
  name: 'Tên chatbot', logoDataUrl: 'Logo',
  greeting: 'Lời chào', languages: 'Ngôn ngữ hỗ trợ', suggestedQuestions: 'Câu hỏi gợi ý',
  workingHours:'Giờ trực',
};
export interface ChatbotSettingsSnapshot {
  settings: ChatbotSettings; revision: number; updatedAt: string | null; updatedBy: string | null;
  trial?:TrialSummary|null;
}
export interface SettingsHistoryEntry {
  id: string; revision: number; actorName: string; createdAt: string; changedFields: (keyof ChatbotSettings)[]; documentChange?:boolean;
}
export interface SettingsHistoryPage { entries: SettingsHistoryEntry[]; nextCursor: string | null; }
export interface SettingsHistoryDetail extends SettingsHistoryEntry { previous: ChatbotSettings; settings: ChatbotSettings; }
export interface WorkingStatus { isOpen:boolean; nextShiftAt:string|null; notice:string|null; }
export function normalizeSettings(settings:Partial<ChatbotSettings>):ChatbotSettings {
  const defaults=structuredClone(DEFAULT_CHATBOT_SETTINGS);
  return {
    name:settings.name??defaults.name,
    logoDataUrl:settings.logoDataUrl??defaults.logoDataUrl,
    greeting:settings.greeting??defaults.greeting,
    languages:settings.languages??defaults.languages,
    suggestedQuestions:settings.suggestedQuestions??defaults.suggestedQuestions,
    workingHours:settings.workingHours??defaults.workingHours,
  };
}
export function workingStatus(settings:ChatbotSettings,now=new Date()):WorkingStatus {
  const minute=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3));
  const vn=new Date(now.getTime()+7*3600000),dayStart=Date.UTC(vn.getUTCFullYear(),vn.getUTCMonth(),vn.getUTCDate())-7*3600000;
  let next:number|null=null;
  for(let offset=-1;offset<=14;offset++){
    const day=(vn.getUTCDay()+offset+7)%7,shift=settings.workingHours.find(item=>item.day===day && item.enabled);if(!shift)continue;
    const start=dayStart+offset*86400000+minute(shift.start)*60000;
    const end=dayStart+offset*86400000+(minute(shift.end)+(minute(shift.end)<=minute(shift.start)?1440:0))*60000;
    if(start<=now.getTime() && now.getTime()<end)return {isOpen:true,nextShiftAt:null,notice:null};
    if(start>now.getTime() && (next===null || start<next))next=start;
  }
  return {isOpen:false,nextShiftAt:next===null?null:new Date(next).toISOString(),
    notice:'Hiện tại đang ngoài giờ trực. Yêu cầu của Bạn được giữ trong hàng đợi; chưa có thời gian phản hồi cụ thể.'};
}

