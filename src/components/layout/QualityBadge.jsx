import badge from '../../assets/iso-13485.svg';
import './QualityBadge.css';

export function QualityBadge() {
  return (
    <div className="um-quality-band">
      <img
        src={badge}
        alt="Unite Medical® — ISO 13485:2016 Certified Quality Management System"
        width="348"
        height="80"
      />
    </div>
  );
}
