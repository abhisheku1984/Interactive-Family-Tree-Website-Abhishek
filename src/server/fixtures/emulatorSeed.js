/**
 * Development fixture shaped exactly like a Google Form -> Sheet export.
 *
 * This data is ONLY served by the emulator adapter (SHEETS_MODE=emulator) and
 * the UI badges it as sample data. Production reads the real Google Sheet.
 *
 * It deliberately contains the awkward cases the app must survive:
 *   - a person whose parent is unknown (placeholder ancestor)
 *   - multiple marriages
 *   - a living person with no consent (hidden from public visitors)
 *   - a private record
 *   - the same person submitted twice with conflicting details
 *   - two different people with the same name (never auto-merged)
 *   - an unconnected record and a second, separate family branch
 */

export const PEOPLE_HEADERS = [
  'Timestamp',
  'Full Name',
  'Gender',
  'Date of Birth',
  'Date of Death',
  'Photograph',
  'Birthplace',
  'Education',
  'Profession',
  'Family Background',
  'Ancestral Village',
  'Biography',
  'Historical Information',
  "Father's Name",
  "Mother's Name",
  'Spouse Name',
  'Branch',
  'Privacy Setting',
  'Consent to Publish',
  'Email',
  'Mobile Number',
  'Person ID',
  'Status',
];

const KEY_BY_HEADER = {
  Timestamp: 'ts',
  'Full Name': 'name',
  Gender: 'gender',
  'Date of Birth': 'dob',
  'Date of Death': 'dod',
  Photograph: 'photo',
  Birthplace: 'birthplace',
  Education: 'education',
  Profession: 'profession',
  'Family Background': 'background',
  'Ancestral Village': 'village',
  Biography: 'bio',
  'Historical Information': 'history',
  "Father's Name": 'father',
  "Mother's Name": 'mother',
  'Spouse Name': 'spouse',
  Branch: 'branch',
  'Privacy Setting': 'visibility',
  'Consent to Publish': 'consent',
  Email: 'email',
  'Mobile Number': 'phone',
  'Person ID': 'id',
  Status: 'status',
};

function row(fields) {
  return PEOPLE_HEADERS.map((header) => {
    const value = fields[KEY_BY_HEADER[header]];
    return value === undefined || value === null ? '' : String(value);
  });
}

const VILLAGE = 'Rampur, Sitapur';
const TS = '2026-11-02 09:14:22';

const PEOPLE = [
  // ---- Generation 1: the eldest recorded generation -----------------------
  {
    ts: TS, name: 'Unknown', gender: 'Male', dod: 'unknown', photo: '', birthplace: '',
    profession: '', village: VILLAGE, bio: '',
    history: 'The eldest known ancestor of the Rampur family. His name was not passed down; only his son Shyam Lal is recorded.',
    branch: 'Rampur', visibility: 'public', consent: 'Yes', id: 'FAM-G00000', status: 'Verified',
  },
  {
    ts: TS, name: 'Shyam Lal', gender: 'Male', dob: '1898', dod: '1971', photo: '',
    birthplace: 'Rampur, Sitapur', education: 'Primary school, Rampur', profession: 'Farmer and village accountant (patwari)',
    background: 'Eldest son of the Rampur family. Kept the village land records for forty years.',
    village: VILLAGE,
    bio: 'Shyam Lal tilled the family land and served as the village patwari. He was known for settling land disputes without going to court, and for the mango orchard he planted behind the house in 1928.',
    history: 'Survived the 1918 influenza epidemic, which took two of his siblings. Kept a hand-written ledger of village births and deaths that the family still holds.',
    father: 'Unknown', spouse: 'Sita Devi', branch: 'Rampur', visibility: 'public', consent: 'Yes', id: 'FAM-000001', status: 'Verified',
  },
  {
    ts: TS, name: 'Sita Devi', gender: 'Female', dob: '1905', dod: '1980', photo: '',
    birthplace: 'Bhainsa, Sitapur', education: 'Home-schooled', profession: 'Homemaker and midwife',
    background: 'Married into the Rampur family in 1922.',
    village: VILLAGE,
    bio: 'Sita Devi trained as a village midwife and delivered more than two hundred children in and around Rampur. Families walked from neighbouring villages to call her.',
    history: 'Her midwifery kit, a brass case of instruments, was kept by her daughter-in-law Kamla and later donated to the district museum.',
    spouse: 'Shyam Lal', branch: 'Rampur', visibility: 'public', consent: 'Yes', id: 'FAM-000002', status: 'Verified',
  },

  // ---- Generation 2 -------------------------------------------------------
  {
    ts: TS, name: 'Ramesh Kumar', gender: 'Male', dob: '1930-04-12', dod: '2010-09-03', photo: '',
    birthplace: 'Rampur, Sitapur', education: 'B.Sc. Engineering, Banaras Hindu University',
    profession: 'Railway engineer, Indian Railways',
    background: 'Eldest son of Shyam Lal and Sita Devi.',
    village: VILLAGE,
    bio: 'The first in the family to attend university. Ramesh joined Indian Railways in 1954 and worked on bridge projects across Uttar Pradesh and Andhra Pradesh, settling the family in Hyderabad in 1962.',
    history: 'Moved the family from Rampur to Hyderabad in 1962 after his posting to the Secunderabad division. His transfer papers and the 1962 railway housing allotment letter are preserved in the family archive.',
    father: 'Shyam Lal', mother: 'Sita Devi', spouse: 'Kamla Devi', branch: 'Rampur', visibility: 'public',
    consent: 'Yes', email: 'ramesh.archive@example.com', id: 'FAM-000003', status: 'Verified',
  },
  {
    ts: TS, name: 'Kamla Devi', gender: 'Female', dob: '1935-01-05', dod: '2018-06-19', photo: '',
    birthplace: 'Bhainsa, Sitapur', education: 'Matriculation', profession: 'Schoolteacher',
    background: 'Married Ramesh Kumar in 1953.',
    village: VILLAGE,
    bio: 'Kamla taught Hindi at a government girls school in Hyderabad for twenty-six years. She kept the family’s oral histories in a series of notebooks, which became the starting point for this archive.',
    history: 'Compiled eleven notebooks of family history between 1975 and 2016, recording names and stories that had only ever been spoken aloud.',
    spouse: 'Ramesh Kumar', branch: 'Rampur', visibility: 'public', consent: 'Yes', id: 'FAM-000004', status: 'Verified',
  },
  {
    ts: TS, name: 'Mohan Lal', gender: 'Male', dob: '1933-08-21', dod: '2015-02-11', photo: '',
    birthplace: 'Rampur, Sitapur', education: 'Intermediate', profession: 'District cooperative bank clerk',
    background: 'Second son of Shyam Lal and Sita Devi.',
    village: VILLAGE,
    bio: 'Mohan stayed in Sitapur and looked after the ancestral house while his elder brother moved south. He served the district cooperative bank for thirty-one years.',
    history: 'Cared for the Rampur house until 2011 and refused offers to sell the ancestral land.',
    father: 'Shyam Lal', mother: 'Sita Devi', spouse: 'Savitri Devi, Gita Devi', branch: 'Rampur',
    visibility: 'public', consent: 'Yes', id: 'FAM-000005', status: 'Verified',
  },
  {
    ts: TS, name: 'Savitri Devi', gender: 'Female', dob: '1938-03-17', dod: '', photo: '',
    birthplace: 'Rampur, Sitapur', education: 'Primary', profession: 'Homemaker',
    background: 'First wife of Mohan Lal, married 1957.',
    village: VILLAGE, bio: 'Savitri raised four children in Rampur and is remembered for her kitchen garden and her pickle recipes.',
    history: '', spouse: 'Mohan Lal', branch: 'Rampur', visibility: 'public', consent: 'Yes',
    phone: '+91 90000 00031', id: 'FAM-000006', status: 'Verified',
  },
  {
    ts: TS, name: 'Gita Devi', gender: 'Female', dob: '1948-11-30', dod: '', photo: '',
    birthplace: 'Lakhimpur', education: 'Matriculation', profession: 'Tailor',
    background: 'Second wife of Mohan Lal, married 1979.',
    village: VILLAGE, bio: 'Gita ran a tailoring business from the front room of the Rampur house and trained six local women.',
    history: '', spouse: 'Mohan Lal', branch: 'Rampur', visibility: 'family', consent: 'No',
    phone: '+91 90000 00032', id: 'FAM-000007', status: 'Verified',
  },

  // ---- Generation 3 -------------------------------------------------------
  {
    ts: TS, name: 'Suresh Kumar', gender: 'Male', dob: '1958-02-14', dod: '', photo: 'https://i.pravatar.cc/320?img=12',
    birthplace: 'Sitapur', education: 'M.Tech, Jawaharlal Nehru Technological University',
    profession: 'Retired civil engineer',
    background: 'Eldest son of Ramesh Kumar and Kamla Devi.',
    village: VILLAGE,
    bio: 'Suresh grew up in Hyderabad, studied structural engineering, and spent thirty-four years with a public sector consultancy. He restored the family photograph collection in 2019.',
    history: '', father: 'Ramesh Kumar', mother: 'Kamla Devi', spouse: 'Sunita Devi',
    branch: 'Hyderabad', visibility: 'public', consent: 'Yes', email: 'suresh.k@example.com',
    phone: '+91 90000 00011', id: 'FAM-000010', status: 'Verified',
  },
  {
    ts: TS, name: 'Sunita Devi', gender: 'Female', dob: '1960-07-08', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'B.A. English', profession: 'Homemaker, former librarian',
    background: 'Married Suresh Kumar in 1985.',
    village: 'Hyderabad', bio: 'Sunita worked at the City Central Library before her marriage and still volunteers to catalogue the family archive.',
    history: '', spouse: 'Suresh Kumar', branch: 'Hyderabad', visibility: 'public', consent: 'Yes',
    phone: '+91 90000 00012', status: 'Verified',
  },
  {
    ts: TS, name: 'Anil Kumar', gender: 'Male', dob: '1961-09-02', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'B.Com', profession: 'Bank manager',
    background: 'Second son of Ramesh Kumar and Kamla Devi.',
    village: VILLAGE, bio: 'Anil joined a nationalised bank in 1983 and managed branches in Hyderabad and Warangal.',
    history: '', father: 'Ramesh Kumar', mother: 'Kamla Devi', spouse: 'Rekha Kumari',
    branch: 'Hyderabad', visibility: 'public', consent: 'Yes', email: 'anil.k@example.com', status: 'Verified',
  },
  {
    ts: TS, name: 'Rekha Kumari', gender: 'Female', dob: '1963-12-19', dod: '', photo: '',
    birthplace: 'Warangal', education: 'B.Sc.', profession: 'Science teacher',
    background: 'Married Anil Kumar in 1988.',
    village: 'Warangal', bio: 'Rekha has taught science at a government school in Secunderabad since 1990.',
    history: '', spouse: 'Anil Kumar', branch: 'Hyderabad', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Meena Sharma', gender: 'Female', dob: '1964-05-25', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'M.A. History', profession: 'College lecturer',
    background: 'Daughter of Ramesh Kumar and Kamla Devi.',
    village: VILLAGE, bio: 'Meena teaches history at a degree college and wrote the introductory essay for this archive.',
    history: '', father: 'Ramesh Kumar', mother: 'Kamla Devi', spouse: 'Rajesh Sharma',
    branch: 'Hyderabad', visibility: 'public', consent: 'Yes', email: 'meena.s@example.com', status: 'Verified',
  },
  {
    ts: TS, name: 'Rajesh Sharma', gender: 'Male', dob: '1962-01-30', dod: '', photo: '',
    birthplace: 'Jaipur', education: 'LL.B.', profession: 'Advocate',
    background: 'Married Meena Sharma in 1989. Son of Ram Sharma and Shanti Devi of Jaipur.',
    village: 'Jaipur', bio: 'Rajesh practises civil law in Hyderabad and has advised the family on the ancestral land records.',
    history: '', father: 'Ram Sharma', mother: 'Shanti Devi', spouse: 'Meena Sharma',
    branch: 'Jaipur', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Deepak Lal', gender: 'Male', dob: '1965-03-11', dod: '', photo: '',
    birthplace: 'Sitapur', education: 'B.Sc. Agriculture', profession: 'Agricultural officer',
    background: 'Son of Mohan Lal and Savitri Devi.',
    village: VILLAGE, bio: 'Deepak manages the family land in Rampur and works for the district agriculture office.',
    history: '', father: 'Mohan Lal', mother: 'Savitri Devi', spouse: 'Kavita Lal',
    branch: 'Rampur', visibility: 'public', consent: 'Yes', phone: '+91 90000 00033', status: 'Verified',
  },
  {
    ts: TS, name: 'Kavita Lal', gender: 'Female', dob: '1968-06-06', dod: '', photo: '',
    birthplace: 'Sitapur', education: 'Intermediate', profession: 'Anganwadi worker',
    background: 'Married Deepak Lal in 1992.',
    village: VILLAGE, bio: 'Kavita runs the village anganwadi and keeps the Rampur house in order.',
    history: '', spouse: 'Deepak Lal', branch: 'Rampur', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Pooja Lal', gender: 'Female', dob: '1968-10-14', dod: '', photo: '',
    birthplace: 'Sitapur', education: 'B.Ed.', profession: 'Primary school teacher',
    background: 'Daughter of Mohan Lal and Savitri Devi.',
    village: VILLAGE, bio: 'Pooja teaches at the primary school in Rampur.',
    history: '', father: 'Mohan Lal', mother: 'Savitri Devi', branch: 'Rampur',
    visibility: 'public', consent: 'Yes', status: 'Verified',
  },

  // ---- Generation 4 -------------------------------------------------------
  {
    ts: TS, name: 'Abhishek Kumar', gender: 'Male', dob: '1990-04-18', dod: '', photo: 'https://i.pravatar.cc/320?img=33',
    birthplace: 'Hyderabad', education: 'B.Tech Computer Science, M.B.A.',
    profession: 'Software engineer',
    background: 'Son of Suresh Kumar and Sunita Devi.',
    village: VILLAGE,
    bio: 'Abhishek built the first version of this family archive so that the notebooks his grandmother kept could be shared with cousins spread across three countries.',
    history: 'Started digitising Kamla Devi\u2019s notebooks in 2024 after finding them in a steel trunk at the Hyderabad house.',
    father: 'Suresh Kumar', mother: 'Sunita Devi', spouse: 'Shreya Kumar',
    branch: 'Hyderabad', visibility: 'public', consent: 'Yes', email: 'abhishek.k@example.com',
    phone: '+91 90000 00021', id: 'FAM-000020', status: 'Verified',
  },
  {
    // Same person, submitted a second time with different details (merge demo).
    ts: '2026-11-18 18:02:11', name: 'Abhishek Kumar', gender: 'Male', dob: '1990-04-18', dod: '', photo: '',
    birthplace: 'Hyderabad', education: '', profession: 'Software architect',
    background: '', village: '',
    bio: '', history: '', father: 'Suresh Kumar', mother: 'Sunita Devi', spouse: 'Shreya Kumar',
    branch: 'Hyderabad', visibility: 'public', consent: 'Yes', email: 'abhishek.k@example.com',
    phone: '', id: 'FAM-000020', status: 'Verified',
  },
  {
    ts: TS, name: 'Shreya Kumar', gender: 'Female', dob: '1992-08-09', dod: '', photo: '',
    birthplace: 'Bengaluru', education: 'M.Sc. Data Science', profession: 'Data analyst',
    background: 'Married Abhishek Kumar in 2017.',
    village: 'Bengaluru', bio: 'Shreya moved to Hyderabad in 2017 and now works as a data analyst.',
    history: '', spouse: 'Abhishek Kumar', branch: 'Hyderabad', visibility: 'public', consent: 'Yes',
    phone: '+91 90000 00022', status: 'Verified',
  },
  {
    ts: TS, name: 'Priya Kumar', gender: 'Female', dob: '1993-11-27', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'M.A. Psychology', profession: 'Clinical psychologist',
    background: 'Daughter of Suresh Kumar and Sunita Devi.',
    village: VILLAGE, bio: 'Priya practises in Hyderabad.',
    history: '', father: 'Suresh Kumar', mother: 'Sunita Devi', branch: 'Hyderabad',
    visibility: 'public', consent: 'No', status: 'Verified',
  },
  {
    ts: TS, name: 'Vikram Kumar', gender: 'Male', dob: '1992-02-02', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'B.E. Mechanical', profession: 'Production engineer',
    background: 'Son of Anil Kumar and Rekha Kumari.',
    village: VILLAGE, bio: 'Vikram works at an automotive plant near Hyderabad.',
    history: '', father: 'Anil Kumar', mother: 'Rekha Kumari', spouse: 'Divya Menon',
    branch: 'Hyderabad', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Divya Menon', gender: 'Female', dob: '1993-05-16', dod: '', photo: '',
    birthplace: 'Kochi', education: 'B.Arch.', profession: 'Architect',
    background: 'Married Vikram Kumar in 2019.',
    village: 'Kochi', bio: 'Divya is an architect with a practice in Hyderabad.',
    history: '', spouse: 'Vikram Kumar', branch: 'Hyderabad', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Neha Kumar', gender: 'Female', dob: '1995-07-21', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'B.Tech Electronics', profession: 'Embedded systems engineer',
    background: 'Daughter of Anil Kumar and Rekha Kumari.',
    village: VILLAGE, bio: 'Neha designs firmware for medical devices.',
    history: '', father: 'Anil Kumar', mother: 'Rekha Kumari', spouse: 'Arjun Rao',
    branch: 'Hyderabad', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Arjun Rao', gender: 'Male', dob: '1991-03-25', dod: '', photo: '',
    birthplace: 'Vijayawada', education: 'M.B.A.', profession: 'Product manager',
    background: 'Married Neha Kumar in 2021.',
    village: 'Vijayawada', bio: 'Arjun has asked for his details to stay within the immediate family for now.',
    history: '', spouse: 'Neha Kumar', branch: 'Hyderabad', visibility: 'private', consent: 'Yes',
    email: 'arjun.r@example.com', phone: '+91 90000 00023', status: 'Verified',
  },
  {
    ts: TS, name: 'Karan Sharma', gender: 'Male', dob: '1994-09-12', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'B.B.A.', profession: 'Business analyst',
    background: 'Son of Meena Sharma and Rajesh Sharma.',
    village: 'Jaipur', bio: 'Karan lives in Pune and works as a business analyst.',
    history: '', father: 'Rajesh Sharma', mother: 'Meena Sharma', branch: 'Jaipur',
    visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Ananya Sharma', gender: 'Female', dob: '1997-12-08', dod: '', photo: '',
    birthplace: 'Hyderabad', education: 'B.Des.', profession: 'Graphic designer',
    background: 'Daughter of Meena Sharma and Rajesh Sharma.',
    village: 'Jaipur', bio: 'Ananya designed the family crest used in the header of this archive.',
    history: '', father: 'Rajesh Sharma', mother: 'Meena Sharma', branch: 'Jaipur',
    visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Rohit Lal', gender: 'Male', dob: '1996-06-30', dod: '', photo: '',
    birthplace: 'Sitapur', education: 'B.Sc. Nursing', profession: 'Staff nurse',
    background: 'Son of Deepak Lal and Kavita Lal.',
    village: VILLAGE, bio: 'Rohit works at the district hospital in Sitapur.',
    history: '', father: 'Deepak Lal', mother: 'Kavita Lal', branch: 'Rampur',
    visibility: 'public', consent: 'Yes', status: 'Verified',
  },

  // ---- Generation 5 -------------------------------------------------------
  {
    ts: TS, name: 'Aarav Kumar', gender: 'Male', dob: '2020-01-19', dod: '', photo: '',
    birthplace: 'Hyderabad', education: '', profession: '',
    background: 'Son of Abhishek Kumar and Shreya Kumar.',
    village: 'Hyderabad', bio: '', history: '',
    father: 'Abhishek Kumar', mother: 'Shreya Kumar', branch: 'Hyderabad',
    visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Ira Kumar', gender: 'Female', dob: '2023-05-04', dod: '', photo: '',
    birthplace: 'Hyderabad', education: '', profession: '',
    background: 'Daughter of Abhishek Kumar and Shreya Kumar.',
    village: 'Hyderabad', bio: '', history: '',
    father: 'Abhishek Kumar', mother: 'Shreya Kumar', branch: 'Hyderabad',
    visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Vivaan Kumar', gender: 'Male', dob: '2021-08-15', dod: '', photo: '',
    birthplace: 'Hyderabad', education: '', profession: '',
    background: 'Son of Vikram Kumar and Divya Menon.',
    village: 'Hyderabad', bio: '', history: '',
    father: 'Vikram Kumar', mother: 'Divya Menon', branch: 'Hyderabad',
    visibility: 'family', consent: 'Yes', status: 'Pending',
  },
  {
    ts: TS, name: 'Myra Rao', gender: 'Female', dob: '2024-02-11', dod: '', photo: '',
    birthplace: 'Hyderabad', education: '', profession: '',
    background: 'Daughter of Neha Kumar and Arjun Rao.',
    village: 'Hyderabad', bio: '', history: '',
    father: 'Arjun Rao', mother: 'Neha Kumar', branch: 'Hyderabad',
    visibility: 'family', consent: 'Yes', status: 'Pending',
  },

  // ---- Another branch of the wider family (separate component) ------------
  {
    ts: TS, name: 'Ram Sharma', gender: 'Male', dob: '1936', dod: '2009', photo: '',
    birthplace: 'Jaipur', education: '', profession: 'Cloth merchant',
    background: 'Father of Rajesh Sharma.',
    village: 'Jaipur', bio: 'Ram ran a cloth shop in the old city of Jaipur.',
    history: '', spouse: 'Shanti Devi', branch: 'Jaipur', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Shanti Devi', gender: 'Female', dob: '1938', dod: '', photo: '',
    birthplace: 'Jaipur', education: '', profession: 'Homemaker',
    background: 'Mother of Rajesh Sharma.',
    village: 'Jaipur', bio: '', history: '', spouse: 'Ram Sharma', branch: 'Jaipur',
    visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Lakshmi Nair', gender: 'Female', dob: '1940-09-09', dod: '', photo: '',
    birthplace: 'Thrissur', education: 'B.A. Malayalam', profession: 'Retired schoolteacher',
    background: 'Matriarch of the Nair family, connected to the Hyderabad branch through Divya Menon.',
    village: 'Thrissur', bio: 'Lakshmi taught Malayalam literature for thirty years in Thrissur.',
    history: '', spouse: 'Krishnan Nair', branch: 'Nair', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Krishnan Nair', gender: 'Male', dob: '1938-02-20', dod: '2016-07-14', photo: '',
    birthplace: 'Thrissur', education: 'Diploma in Civil Engineering', profession: 'Public works engineer',
    background: 'Married Lakshmi Nair in 1962.',
    village: 'Thrissur', bio: 'Krishnan built bridges for the state public works department.',
    history: '', spouse: 'Lakshmi Nair', branch: 'Nair', visibility: 'public', consent: 'Yes', status: 'Verified',
  },
  {
    ts: TS, name: 'Anand Nair', gender: 'Male', dob: '1968-11-02', dod: '', photo: '',
    birthplace: 'Thrissur', education: 'M.Sc. Physics', profession: 'School principal',
    background: 'Son of Krishnan Nair and Lakshmi Nair, cousin of Divya Menon.',
    village: 'Thrissur', bio: '', history: '', father: 'Krishnan Nair', mother: 'Lakshmi Nair',
    branch: 'Nair', visibility: 'public', consent: 'Yes', status: 'Verified',
  },

  // ---- Unconnected submissions awaiting an admin --------------------------
  {
    ts: '2026-11-20 11:41:00', name: 'Ram Singh', gender: 'Male', dob: '', dod: '', photo: '',
    birthplace: '', education: '', profession: '', background: 'Believes he is related through the Sitapur side.',
    village: 'Sitapur', bio: '', history: '', branch: '', visibility: 'family', consent: 'Yes', status: 'Pending',
  },
  {
    ts: '2026-11-21 19:03:44', name: 'Ram Singh', gender: 'Male', dob: '', dod: '', photo: '',
    birthplace: '', education: '', profession: 'Farmer', background: 'Submitted on behalf of an elder relative.',
    village: 'Sitapur', bio: '', history: '', branch: '', visibility: 'family', consent: 'Yes', status: 'Pending',
  },
];

export const RELATIONSHIP_HEADERS = [
  'Type',
  'From Person ID',
  'To Person ID',
  'Role',
  'Status',
  'Start Date',
  'End Date',
  'Notes',
];

const RELATIONSHIPS = [
  ['Spouse', 'FAM-000005', 'FAM-000007', 'Spouse', 'Married', '1979-04-22', '', 'Second marriage for Mohan Lal'],
];

/**
 * Rows without an explicit Person ID get a deterministic stand-in so repeated
 * seeding produces byte-identical data (buildSeed must be idempotent).
 */
function seedIdFor(index) {
  return `FAM-9${String(index).padStart(5, '0')}`;
}

export function buildSeed() {
  const peopleRows = PEOPLE.map((person, index) => ({
    rowNumber: index + 2,
    cells: row({ ...person, id: person.id || seedIdFor(index) }),
  }));

  const relationshipRows = RELATIONSHIPS.map((cells, index) => ({
    rowNumber: index + 2,
    cells,
  }));

  return {
    people: { headers: PEOPLE_HEADERS, rows: peopleRows },
    relationships: { headers: RELATIONSHIP_HEADERS, rows: relationshipRows },
    meta: { seededAt: new Date().toISOString(), fixture: true },
  };
}

export const SEED_PEOPLE = PEOPLE;
